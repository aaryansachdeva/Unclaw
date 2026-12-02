// Dev control center (dev builds only; electron/controlWindow.ts opens it at #control). Plays the captured
// expression library, gestures and raw Live Link takes on the character, shows their curves, and tunes them:
// intensity, speed, a held head offset for poses, head keyframes and the capture take's own head motion for
// gestures. Saving writes soul-models/expression_tuning.json, which soul applies to everything that uses the
// library (chat moods, idle beats, gestures). Also: live neck posture, body clips, manual face sliders, and a hold
// switch that pauses idle beats while tuning.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  evalKeys, faceNeutral, getCatalog, playClip, saveTuning, sendUE, setHold, takeHead,
  type Catalog, type ClipSpec, type GestureTuning, type HeadKey, type Plot, type PoseTuning, type Tuning,
} from './api';
import { CurvePlot } from './CurvePlot';
import { HeadTrackEditor, PRESETS, presetKeys } from './HeadTrackEditor';
import './control.css';

type Kind = 'pose' | 'gesture' | 'take';
type Sel = { kind: Kind; name: string };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function Slider({ label, value, min, max, step, onChange, unit = '', reset }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; unit?: string; reset?: number;
}) {
  return (
    <label className="cc-slider">
      <span className="cc-slider-l">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))}
        onDoubleClick={() => reset !== undefined && onChange(reset)} />
      <span className="cc-slider-v">{value.toFixed(step < 0.1 ? 2 : 1)}{unit}</span>
    </label>
  );
}

const FACE_GROUPS: [string, RegExp][] = [
  ['Brows', /^Brow/], ['Eyes', /^Eye(Blink|Squint|Wide)/], ['Gaze', /^EyeLook/], ['Mouth', /^Mouth/],
  ['Jaw / tongue', /^(Jaw|Tongue)/], ['Cheeks / nose', /^(Cheek|Nose)/],
];

export function ControlCenter() {
  const [cat, setCat] = useState<Catalog | null>(null);
  const [err, setErr] = useState('');
  const [tuning, setTuning] = useState<Tuning>({});
  const [savedJson, setSavedJson] = useState('{}');
  const [tab, setTab] = useState<Kind>('gesture');
  const [filter, setFilter] = useState('');
  const [sel, setSel] = useState<Sel | null>(null);
  const [mirror, setMirror] = useState(false);
  const [blinks, setBlinks] = useState(false);
  const [loop, setLoop] = useState(false);
  const [holdS, setHoldS] = useState(2.5);
  const [take, setTake] = useState({ start: 0, end: 0, head: true });
  const [presetAt, setPresetAt] = useState(0.2);
  const [plot, setPlot] = useState<Plot | null>(null);
  const [playing, setPlaying] = useState<{ t0: number; dur: number } | null>(null);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [hold, setHoldState] = useState(false);
  const [status, setStatus] = useState('');
  const [neck, setNeck] = useState({ yaw: 0, pitch: 0, roll: 0, blend: 0.4 });
  const [body, setBody] = useState({ doIdle: 0, doTalking: 0, doAction: 0, doGesture: 0 });
  const [face, setFace] = useState<Record<string, number>>({});
  const [faceLive, setFaceLive] = useState(false);
  const holdBefore = useRef<boolean | null>(null);
  const loopTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const c = await getCatalog();
      setCat(c); setTuning(clone(c.tuning || {})); setSavedJson(JSON.stringify(c.tuning || {})); setHoldState(c.hold); setErr('');
      return c;
    } catch (e) { setErr(String(e)); return null; }
  }, []);

  // Hold idle beats while the control center is open; put back what was there when it closes.
  useEffect(() => {
    void (async () => {
      const c = await load();
      if (c && holdBefore.current === null) {
        holdBefore.current = c.hold;
        if (!c.hold) { await setHold(true).catch(() => undefined); setHoldState(true); }
      }
    })();
    const restore = () => { if (holdBefore.current === false) void setHold(false, true).catch(() => undefined); };
    window.addEventListener('beforeunload', restore);
    return () => window.removeEventListener('beforeunload', restore);
  }, [load]);

  // playhead
  useEffect(() => {
    if (!playing) { setPlayhead(null); return undefined; }
    let raf = 0;
    const tick = () => {
      const t = (performance.now() - playing.t0) / 1000;
      if (t > playing.dur) { setPlayhead(null); setPlaying(null); return; }
      setPlayhead(t); raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const dirty = JSON.stringify(tuning) !== savedJson;
  const poseEntry = (name: string): PoseTuning => tuning.poses?.[name] ?? {};
  const gestEntry = (name: string): GestureTuning => tuning.gestures?.[name] ?? {};
  const setPose = (name: string, e: PoseTuning) => setTuning((t) => ({ ...t, poses: { ...(t.poses ?? {}), [name]: e } }));
  const setGest = (name: string, e: GestureTuning) => setTuning((t) => ({ ...t, gestures: { ...(t.gestures ?? {}), [name]: e } }));
  const takeConv = { gain: tuning.take_head?.gain ?? 1, sign: (tuning.take_head?.sign ?? [1, 1, 1]) as [number, number, number] };

  const spec = useCallback((s: Sel, original = false): ClipSpec => {
    if (s.kind === 'pose') return { kind: 'pose', name: s.name, tuning: original ? {} : poseEntry(s.name), hold_s: holdS, mirror, blinks };
    if (s.kind === 'gesture') return { kind: 'gesture', name: s.name, tuning: original ? {} : gestEntry(s.name), mirror, blinks };
    return { kind: 'take', name: s.name, mirror, take: { start_s: take.start, end_s: take.end, head: take.head, gain: takeConv.gain, sign: takeConv.sign } };
  }, [tuning, holdS, mirror, blinks, take]); // eslint-disable-line react-hooks/exhaustive-deps

  const play = useCallback(async (s: Sel | null = sel, original = false, doPlay = true) => {
    if (!s) return;
    if (loopTimer.current) { window.clearTimeout(loopTimer.current); loopTimer.current = null; }
    try {
      const r = await playClip({ ...spec(s, original), play: doPlay });
      setPlot(r.plot);
      if (doPlay) {
        setPlaying({ t0: performance.now(), dur: r.duration });
        setStatus(`${original ? 'original ' : ''}${s.name}: ${r.duration.toFixed(1)} s`);
        if (loop) loopTimer.current = window.setTimeout(() => void play(s, original), (r.duration + 0.4) * 1000);
      }
    } catch (e) { setStatus(String(e)); }
  }, [sel, spec, loop]);

  useEffect(() => () => { if (loopTimer.current) window.clearTimeout(loopTimer.current); }, []);
  // re-plot when the tuning of the selected clip changes (no playback)
  useEffect(() => { if (sel) { const id = window.setTimeout(() => void play(sel, false, false), 150); return () => window.clearTimeout(id); } return undefined; },
    [tuning, sel?.name, sel?.kind, mirror, take]); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = async () => {
    if (loopTimer.current) { window.clearTimeout(loopTimer.current); loopTimer.current = null; }
    setPlaying(null); await faceNeutral().catch(() => undefined);
  };

  const save = async () => {
    try {
      const t = { ...tuning, version: 1 };
      const r = await saveTuning(t); setSavedJson(JSON.stringify(t)); setStatus(`saved and applied: ${r.path}`);
    } catch (e) { setStatus(String(e)); }
  };

  const toggleHold = async () => {
    try { const r = await setHold(!hold); setHoldState(r.hold); holdBefore.current = null; } catch (e) { setStatus(String(e)); }
  };

  // neck posture: live
  const neckTimer = useRef<number | null>(null);
  const neckRef = useRef(neck);
  const sendNeck = (n: typeof neck) => {
    setNeck(n); neckRef.current = n;
    if (neckTimer.current) return;
    neckTimer.current = window.setTimeout(() => {
      neckTimer.current = null;
      const cur = neckRef.current;
      sendUE({ type: 'posture', neckYaw: cur.yaw, neckPitch: cur.pitch, neckRoll: cur.roll, blend: cur.blend });
    }, 60);
  };

  // manual face: live custom pose
  const faceTimer = useRef<number | null>(null);
  const pushFace = (vals: Record<string, number>) => {
    if (faceTimer.current) window.clearTimeout(faceTimer.current);
    faceTimer.current = window.setTimeout(() => {
      void playClip({ kind: 'custom', channels: vals, hold_s: 30, ease_s: 0.12 }).then((r) => setPlot(r.plot)).catch((e) => setStatus(String(e)));
    }, 120);
  };
  const setFaceCh = (k: string, v: number) => {
    const next = { ...face, [k]: v }; setFace(next); if (faceLive) pushFace(next);
  };

  const list = useMemo(() => {
    if (!cat) return [] as { name: string; sub: string; tuned: boolean }[];
    const f = filter.trim().toLowerCase();
    const rows = tab === 'pose'
      ? cat.poses.map((p) => ({ name: p.name, sub: p.group, tuned: !!tuning.poses?.[p.name] }))
      : tab === 'gesture'
        ? cat.gestures.map((g) => ({ name: g.name, sub: `${g.seconds.toFixed(1)} s`, tuned: !!tuning.gestures?.[g.name] }))
        : cat.takes.map((t) => ({ name: t.name, sub: `${t.label} · ${t.seconds.toFixed(1)} s · head ${Math.max(...t.head_range_deg).toFixed(0)}°`, tuned: false }));
    return rows.filter((r) => !f || r.name.toLowerCase().includes(f) || r.sub.toLowerCase().includes(f));
  }, [cat, tab, filter, tuning]);

  if (err && !cat) {
    return <div className="cc-root"><div className="cc-error">Soul is not reachable: {err}<button type="button" onClick={() => void load()}>Retry</button></div></div>;
  }
  if (!cat) return <div className="cc-root"><div className="cc-empty">Loading…</div></div>;

  const gInfo = sel?.kind === 'gesture' ? cat.gestures.find((g) => g.name === sel.name) : undefined;
  const ge = sel?.kind === 'gesture' ? gestEntry(sel.name) : null;
  const pe = sel?.kind === 'pose' ? poseEntry(sel.name) : null;
  const keys: HeadKey[] = ge?.head ?? [];
  const gDur = Math.max(gInfo?.seconds ?? 2, ...keys.map((k) => k.t + 0.3),
    ge?.head_track ? ge.head_track.yaw.length / ge.head_track.fps : 0);

  return (
    <div className="cc-root">
      <header className="cc-top">
        <strong>Control center</strong>
        <span className="cc-sub">expressions · gestures · Live Link takes · body · posture</span>
        <span className="cc-grow" />
        <button type="button" className={`cc-chip${hold ? ' on' : ''}`} onClick={() => void toggleHold()} title="Pause idle beats and the idle body rotation">
          {hold ? 'Idle beats held' : 'Idle beats running'}
        </button>
        <button type="button" className="cc-chip" onClick={() => void stop()}>Face to neutral</button>
        <button type="button" className={`cc-save${dirty ? ' dirty' : ''}`} disabled={!dirty} onClick={() => void save()}>
          {dirty ? 'Save tuning' : 'Saved'}
        </button>
        {dirty && <button type="button" className="cc-chip" onClick={() => setTuning(JSON.parse(savedJson))}>Revert</button>}
      </header>

      <div className="cc-main">
        <aside className="cc-lib">
          <div className="cc-tabs">
            {(['gesture', 'pose', 'take'] as Kind[]).map((k) => (
              <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                {k === 'pose' ? 'Expressions' : k === 'gesture' ? 'Gestures' : 'Takes'}
              </button>
            ))}
          </div>
          <input className="cc-filter" placeholder="filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="cc-list">
            {list.map((r) => {
              const on = sel?.kind === tab && sel.name === r.name;
              return (
                <div key={r.name} className={`cc-item${on ? ' on' : ''}`}
                  onClick={() => { const s = { kind: tab, name: r.name }; setSel(s); setTake({ start: 0, end: 0, head: true }); }}
                  onDoubleClick={() => void play({ kind: tab, name: r.name })}>
                  <span className="cc-item-n">{r.name}{r.tuned && <em> tuned</em>}</span>
                  <span className="cc-item-s">{r.sub}</span>
                </div>
              );
            })}
          </div>
          <div className="cc-foot">double-click plays · tuning file: {cat.tuning_path.split('/').slice(-2).join('/')}</div>
        </aside>

        <section className="cc-insp">
          {!sel ? <div className="cc-empty">Pick an expression, gesture or take. Double-click plays it on the character.</div> : (
            <>
              <div className="cc-row cc-title">
                <h2>{sel.name}</h2>
                <span className="cc-sub">{sel.kind === 'pose' ? 'held expression' : sel.kind === 'gesture' ? 'gesture clip' : 'raw Live Link take'}</span>
                <span className="cc-grow" />
                <button type="button" className="cc-play" onClick={() => void play()}>Play</button>
                {sel.kind !== 'take' && <button type="button" className="cc-chip" onClick={() => void play(sel, true)}>Play original</button>}
                <button type="button" className={`cc-chip${loop ? ' on' : ''}`} onClick={() => setLoop(!loop)}>Loop</button>
                <button type="button" className={`cc-chip${mirror ? ' on' : ''}`} onClick={() => setMirror(!mirror)}>Mirror</button>
                {sel.kind !== 'take' && <button type="button" className={`cc-chip${blinks ? ' on' : ''}`} onClick={() => setBlinks(!blinks)}>Blinks</button>}
              </div>

              {pe && (
                <div className="cc-card">
                  <Slider label="intensity" value={pe.intensity ?? 1} min={0} max={1.6} step={0.05} reset={1}
                    onChange={(v) => setPose(sel.name, { ...pe, intensity: v })} />
                  <Slider label="hold (preview)" value={holdS} min={0.5} max={8} step={0.5} unit=" s" onChange={setHoldS} />
                  <div className="cc-sec">Held head offset (degrees, while this expression shows)</div>
                  {(['yaw', 'pitch', 'roll'] as const).map((a) => (
                    <Slider key={a} label={a} value={pe.head?.[a] ?? 0} min={-20} max={20} step={0.5} unit="°" reset={0}
                      onChange={(v) => setPose(sel.name, { ...pe, head: { ...(pe.head ?? {}), [a]: v } })} />
                  ))}
                  {tuning.poses?.[sel.name] && <button type="button" className="cc-link" onClick={() => {
                    const p = { ...(tuning.poses ?? {}) }; delete p[sel.name]; setTuning({ ...tuning, poses: p });
                  }}>Remove this tuning</button>}
                </div>
              )}

              {ge && (
                <div className="cc-card">
                  <div className="cc-cols">
                    <Slider label="intensity" value={ge.intensity ?? 1} min={0} max={1.6} step={0.05} reset={1}
                      onChange={(v) => setGest(sel.name, { ...ge, intensity: v })} />
                    <Slider label="speed" value={ge.speed ?? 1} min={0.5} max={1.8} step={0.05} reset={1}
                      onChange={(v) => setGest(sel.name, { ...ge, speed: v })} />
                  </div>
                  <div className="cc-row">
                    <div className="cc-sec">Head movement</div>
                    <span className="cc-grow" />
                    <button type="button" className="cc-chip" onClick={() => void (async () => {
                      try {
                        const r = await takeHead(sel.name, takeConv.gain, takeConv.sign);
                        setGest(sel.name, { ...ge, head_track: r.head_track });
                        setStatus(`head from ${r.take} frames ${r.window[0]}-${r.window[1]}: range yaw ${r.range_deg[0]}°, pitch ${r.range_deg[1]}°, roll ${r.range_deg[2]}°`);
                      } catch (e) { setStatus(String(e)); }
                    })()}>Import head from capture take</button>
                    {ge.head_track && <button type="button" className="cc-chip" onClick={() => setGest(sel.name, { ...ge, head_track: null })}>Remove imported</button>}
                    {keys.length > 0 && <button type="button" className="cc-chip" onClick={() => setGest(sel.name, { ...ge, head: [] })}>Clear keys</button>}
                  </div>
                  <HeadTrackEditor keys={keys} track={ge.head_track} duration={gDur} range={20}
                    playhead={playhead != null ? (playhead - 0.1) * (ge.speed ?? 1) : null}
                    onChange={(k) => setGest(sel.name, { ...ge, head: k })} />
                  <div className="cc-row">
                    <span className="cc-sub">add a move at</span>
                    <input className="cc-num" type="number" step={0.1} min={0} value={presetAt} onChange={(e) => setPresetAt(parseFloat(e.target.value) || 0)} />
                    <span className="cc-sub">s:</span>
                    {PRESETS.map((p) => (
                      <button key={p} type="button" className="cc-chip" onClick={() => {
                        const base = keys.length ? evalKeys(keys, presetAt) : [0, 0, 0] as [number, number, number];
                        const add = presetKeys(p, presetAt, base);
                        const end = add[add.length - 1].t;
                        const kept = keys.filter((k) => k.t < presetAt - 1e-3 || k.t > end + 1e-3);
                        setGest(sel.name, { ...ge, head: [...kept, ...add].sort((a, b) => a.t - b.t) });
                      }}>{p}</button>
                    ))}
                  </div>
                  {tuning.gestures?.[sel.name] && <button type="button" className="cc-link" onClick={() => {
                    const g = { ...(tuning.gestures ?? {}) }; delete g[sel.name]; setTuning({ ...tuning, gestures: g });
                  }}>Remove this tuning</button>}
                </div>
              )}

              {sel.kind === 'take' && (
                <div className="cc-card">
                  <div className="cc-cols">
                    <Slider label="start" value={take.start} min={0} max={cat.takes.find((t) => t.name === sel.name)?.seconds ?? 10} step={0.1} unit=" s"
                      onChange={(v) => setTake({ ...take, start: v })} />
                    <Slider label="end (0 = all)" value={take.end} min={0} max={cat.takes.find((t) => t.name === sel.name)?.seconds ?? 10} step={0.1} unit=" s"
                      onChange={(v) => setTake({ ...take, end: v })} />
                  </div>
                  <div className="cc-row">
                    <button type="button" className={`cc-chip${take.head ? ' on' : ''}`} onClick={() => setTake({ ...take, head: !take.head })}>Head motion</button>
                    <span className="cc-sub">How the phone's head rotation maps onto her (saved with the tuning, used for imports):</span>
                  </div>
                  <div className="cc-row">
                    <Slider label="head gain" value={takeConv.gain} min={0} max={2} step={0.05} reset={1}
                      onChange={(v) => setTuning({ ...tuning, take_head: { ...takeConv, gain: v } })} />
                    {(['yaw', 'pitch', 'roll'] as const).map((a, i) => (
                      <button key={a} type="button" className={`cc-chip${takeConv.sign[i] < 0 ? ' on' : ''}`} onClick={() => {
                        const s = [...takeConv.sign] as [number, number, number]; s[i] = -s[i];
                        setTuning({ ...tuning, take_head: { ...takeConv, sign: s } });
                      }}>flip {a}</button>
                    ))}
                  </div>
                </div>
              )}

              <div className="cc-card">
                <div className="cc-sec">Curves as played (top blendshapes, head in degrees)</div>
                <CurvePlot plot={plot} playhead={playhead} />
              </div>
            </>
          )}
        </section>

        <aside className="cc-live">
          <div className="cc-card">
            <div className="cc-row"><div className="cc-sec">Neck posture (live)</div><span className="cc-grow" />
              <button type="button" className="cc-link" onClick={() => sendNeck({ ...neck, yaw: 0, pitch: 0, roll: 0 })}>reset</button></div>
            {(['yaw', 'pitch', 'roll'] as const).map((a) => (
              <Slider key={a} label={a} value={neck[a]} min={-30} max={30} step={0.5} unit="°" reset={0} onChange={(v) => sendNeck({ ...neck, [a]: v })} />
            ))}
            <Slider label="blend" value={neck.blend} min={0.05} max={2} step={0.05} unit=" s" onChange={(v) => { const n = { ...neck, blend: v }; setNeck(n); neckRef.current = n; }} />
          </div>

          <div className="cc-card">
            <div className="cc-sec">Body clips</div>
            {(['doIdle', 'doTalking', 'doAction', 'doGesture'] as const).map((ev) => (
              <div className="cc-row" key={ev}>
                <select value={body[ev]} onChange={(e) => setBody({ ...body, [ev]: parseInt(e.target.value, 10) })}>
                  {cat.body[ev].map((c, i) => <option key={c} value={i}>{c.replace(/^(Char_|AM_)/, '')}</option>)}
                </select>
                <button type="button" className="cc-chip" onClick={() => {
                  const field = { doIdle: 'idleNum', doTalking: 'talkNum', doAction: 'actionNum', doGesture: 'gestureNum' }[ev];
                  sendUE({ EventType: ev, [field]: body[ev], ...(ev === 'doTalking' ? { talkTime: 6 } : {}) });
                }}>{ev.replace('do', '')}</button>
              </div>
            ))}
            <button type="button" className="cc-link" onClick={() => sendUE({ EventType: 'doIdle', idleNum: 0 })}>back to home idle</button>
          </div>

          <div className="cc-card">
            <div className="cc-row"><div className="cc-sec">Face channels</div><span className="cc-grow" />
              <button type="button" className={`cc-chip${faceLive ? ' on' : ''}`} onClick={() => { const v = !faceLive; setFaceLive(v); if (v) pushFace(face); }}>Live</button>
              <button type="button" className="cc-link" onClick={() => { setFace({}); void faceNeutral(); }}>clear</button></div>
            <div className="cc-facegroups">
              {FACE_GROUPS.map(([g, re]) => (
                <details key={g}>
                  <summary>{g}</summary>
                  {cat.channels.filter((c) => re.test(c)).map((c) => (
                    <Slider key={c} label={c.replace(/^(Eye|Mouth|Brow|Cheek|Nose|Jaw)/, '')} value={face[c] ?? 0} min={0} max={1} step={0.01} reset={0}
                      onChange={(v) => setFaceCh(c, v)} />
                  ))}
                </details>
              ))}
              <details>
                <summary>Head (degrees)</summary>
                {['HeadYaw', 'HeadPitch', 'HeadRoll'].map((c) => (
                  <Slider key={c} label={c.replace('Head', '')} value={face[c] ?? 0} min={-25} max={25} step={0.5} unit="°" reset={0}
                    onChange={(v) => setFaceCh(c, v)} />
                ))}
              </details>
            </div>
          </div>
        </aside>
      </div>
      <footer className="cc-status">{status || 'Idle beats are held while this window is open.'}</footer>
    </div>
  );
}
