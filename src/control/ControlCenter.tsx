// Dev control center (dev builds only; electron/controlWindow.ts opens it at #control). Plays the captured
// expression library, gestures and raw Live Link takes on the character and tunes them: trim, per-channel gains,
// smoothing, intensity, speed, head movement. Saving writes soul-models/expression_tuning.json, which soul applies
// to everything that uses the library (chat moods, idle beats, gestures). The right column is live: how the
// expression mixes with lipsync while she talks (saved at once), a talk test, neck posture, body clips, face sliders.
// Idle beats are held while the window is open.
import { PresencePanel } from './PresencePanel';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  evalKeys, faceNeutral, getCatalog, playClip, saveSpeech, saveTuning, sendUE, setHold, takeHead, talk,
  type Catalog, type ClipSpec, type GestureTuning, type HeadKey, type Plot, type PoseTuning, type SpeechMix,
  type TakeTuning, type Tuning,
} from './api';
import { ChannelEditor } from './ChannelEditor';
import { CurvePlot } from './CurvePlot';
import { HeadTrackEditor, PRESETS, presetKeys } from './HeadTrackEditor';
import { Spark, TrimTimeline } from './TrimTimeline';
import './control.css';

type Kind = 'pose' | 'gesture' | 'take';
type Sel = { kind: Kind; name: string };
type Tab = 'curves' | 'head' | 'feel';
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const pct = (v: number) => `${Math.round(v * 100)}%`;

function Slider({ label, value, min, max, step, onChange, fmt, reset, hint }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void;
  fmt?: (v: number) => string; reset?: number; hint?: string;
}) {
  return (
    <label className="cc-slider" title={hint}>
      <span className="cc-slider-l">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))}
        onDoubleClick={() => reset !== undefined && onChange(reset)} />
      <span className="cc-slider-v">{fmt ? fmt(value) : value.toFixed(step < 0.1 ? 2 : 1)}</span>
    </label>
  );
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="cc-seg">
      {options.map(([v, l]) => <button key={v} type="button" className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" className={`cc-toggle${on ? ' on' : ''}`} onClick={() => onChange(!on)}>
      <span className="cc-toggle-track"><span className="cc-toggle-thumb" /></span>{label}
    </button>
  );
}

const FACE_GROUPS: [string, RegExp][] = [
  ['Brows', /^Brow/], ['Eyes', /^Eye(Blink|Squint|Wide)/], ['Gaze', /^EyeLook/], ['Mouth', /^Mouth/],
  ['Jaw and tongue', /^(Jaw|Tongue)/], ['Cheeks and nose', /^(Cheek|Nose)/],
];
const SPEECH_MODES: [NonNullable<SpeechMix['mode']>, string][] = [['blend', 'Blend'], ['additive', 'Additive'], ['split', 'Split'], ['replace', 'Replace']];
const SPEECH_NOTE: Record<string, string> = {
  blend: 'Lipsync keeps full articulation; the expression adds the share below on top. A low jaw share keeps a hint of surprise but lets the mouth close.',
  additive: 'Lipsync plus the expression on every mouth channel (the current default). Damped by the tiers below.',
  split: 'Lipsync owns jaw, lips closing and rounding; the expression adds only smile, frown and similar.',
  replace: 'Lipsync only on the mouth; the expression shows on brows, eyes and cheeks.',
};

export function ControlCenter() {
  const [cat, setCat] = useState<Catalog | null>(null);
  const [err, setErr] = useState('');
  const [tuning, setTuning] = useState<Tuning>({});
  const [savedJson, setSavedJson] = useState('{}');
  const [speech, setSpeech] = useState<SpeechMix>({});
  const [lib, setLib] = useState<Kind>('gesture');
  const [filter, setFilter] = useState('');
  const [sel, setSel] = useState<Sel | null>(null);
  const [tab, setTab] = useState<Tab>('curves');
  const [mirror, setMirror] = useState(false);
  const [blinks, setBlinks] = useState(true);
  const [loop, setLoop] = useState(false);
  const [holdS, setHoldS] = useState(3);
  const [headOn, setHeadOn] = useState(true);
  const [presetAt, setPresetAt] = useState(0.2);
  const [plot, setPlot] = useState<Plot | null>(null);
  const [peaks, setPeaks] = useState<Record<string, number>>({});
  const [playing, setPlaying] = useState<{ t0: number; dur: number } | null>(null);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [hold, setHoldState] = useState(false);
  const [status, setStatus] = useState('');
  const [line, setLine] = useState("Oh wow, I really didn't see that coming. Tell me everything!");
  const [mood, setMood] = useState('surprised');
  const [neck, setNeck] = useState({ yaw: 0, pitch: 0, roll: 0, blend: 0.4 });
  const [body, setBody] = useState({ doIdle: 0, doTalking: 0, doAction: 0, doGesture: 0 });
  const [face, setFace] = useState<Record<string, number>>({});
  const [faceLive, setFaceLive] = useState(false);
  const holdBefore = useRef<boolean | null>(null);
  const loopTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const c = await getCatalog();
      const t = clone(c.tuning || {});
      setCat(c); setTuning(t); setSavedJson(JSON.stringify(t)); setSpeech(t.speech ?? {}); setHoldState(c.hold); setErr('');
      return c;
    } catch (e) { setErr(String(e)); return null; }
  }, []);

  // Hold idle beats while the window is open; put back what was there when it closes.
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

  const noSpeech = (t: Tuning) => JSON.stringify({ ...t, speech: undefined });
  const dirty = noSpeech(tuning) !== noSpeech(JSON.parse(savedJson) as Tuning);
  const poseE = (n: string): PoseTuning => tuning.poses?.[n] ?? {};
  const gestE = (n: string): GestureTuning => tuning.gestures?.[n] ?? {};
  const takeE = (n: string): TakeTuning => tuning.takes?.[n] ?? {};
  const setPose = (n: string, e: PoseTuning) => setTuning((t) => ({ ...t, poses: { ...(t.poses ?? {}), [n]: e } }));
  const setGest = (n: string, e: GestureTuning) => setTuning((t) => ({ ...t, gestures: { ...(t.gestures ?? {}), [n]: e } }));
  const setTakeE = (n: string, e: TakeTuning) => setTuning((t) => ({ ...t, takes: { ...(t.takes ?? {}), [n]: e } }));
  const takeConv = { gain: tuning.take_head?.gain ?? 1, sign: (tuning.take_head?.sign ?? [1, 1, 1]) as [number, number, number] };

  const spec = useCallback((s: Sel, original = false): ClipSpec => {
    const longHold = loop && s.kind === 'pose';
    if (s.kind === 'pose') return { kind: 'pose', name: s.name, tuning: original ? {} : poseE(s.name), hold_s: longHold ? 60 : holdS, mirror, blinks };
    if (s.kind === 'gesture') return { kind: 'gesture', name: s.name, tuning: original ? {} : gestE(s.name), mirror, blinks };
    return { kind: 'take', name: s.name, tuning: original ? {} : takeE(s.name), mirror, blinks,
      take: { head: headOn, gain: takeConv.gain, sign: takeConv.sign } };
  }, [tuning, holdS, mirror, blinks, loop, headOn]); // eslint-disable-line react-hooks/exhaustive-deps

  const play = useCallback(async (s: Sel | null = sel, original = false, doPlay = true) => {
    if (!s) return;
    if (loopTimer.current) { window.clearTimeout(loopTimer.current); loopTimer.current = null; }
    try {
      const r = await playClip({ ...spec(s, original), play: doPlay });
      setPlot(r.plot); if (r.base_peaks) setPeaks(r.base_peaks);
      if (doPlay) {
        setPlaying({ t0: performance.now(), dur: r.duration });
        setStatus(`Playing ${original ? 'the original ' : ''}${s.name} (${r.duration.toFixed(1)} s)`);
        if (loop && s.kind !== 'pose') loopTimer.current = window.setTimeout(() => void play(s, original), (r.duration + 0.25) * 1000);
      }
    } catch (e) { setStatus(String(e)); }
  }, [sel, spec, loop]);

  useEffect(() => () => { if (loopTimer.current) window.clearTimeout(loopTimer.current); }, []);
  useEffect(() => {
    if (!sel) return undefined;
    const id = window.setTimeout(() => void play(sel, false, false), 160);
    return () => window.clearTimeout(id);
  }, [tuning, sel?.name, sel?.kind, mirror, headOn]); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = async () => {
    if (loopTimer.current) { window.clearTimeout(loopTimer.current); loopTimer.current = null; }
    setPlaying(null); await faceNeutral().catch(() => undefined);
  };
  const save = async () => {
    try {
      const t: Tuning = { ...tuning, speech, version: 1 };
      const r = await saveTuning(t); setTuning(t); setSavedJson(JSON.stringify(t));
      setStatus(`Saved and applied to her expressions (${r.path.split('/').slice(-2).join('/')})`);
    } catch (e) { setStatus(String(e)); }
  };
  const toggleHold = async (v: boolean) => {
    try { const r = await setHold(v); setHoldState(r.hold); holdBefore.current = null; } catch (e) { setStatus(String(e)); }
  };

  // speech mix: live, saved at once
  const speechTimer = useRef<number | null>(null);
  const updateSpeech = (sp: SpeechMix) => {
    setSpeech(sp);
    if (speechTimer.current) window.clearTimeout(speechTimer.current);
    speechTimer.current = window.setTimeout(() => {
      void saveSpeech(sp).then(() => setStatus('Speech mix applied')).catch((e) => setStatus(String(e)));
    }, 250);
  };
  const sm = { mode: speech.mode ?? 'additive', jaw: speech.jaw ?? 0.15, lips: speech.lips ?? 0.5, mouth_mix: speech.mouth_mix ?? 0.55,
    lip_mix: speech.lip_mix ?? 0.45, jaw_mix: speech.jaw_mix ?? 0.2, surprise_jaw: speech.surprise_jaw ?? 0.45 };

  const neckTimer = useRef<number | null>(null);
  const neckRef = useRef(neck);
  const sendNeck = (n: typeof neck) => {
    setNeck(n); neckRef.current = n;
    if (neckTimer.current) return;
    neckTimer.current = window.setTimeout(() => {
      neckTimer.current = null;
      const c = neckRef.current;
      sendUE({ type: 'posture', neckYaw: c.yaw, neckPitch: c.pitch, neckRoll: c.roll, blend: c.blend });
    }, 60);
  };
  const faceTimer = useRef<number | null>(null);
  const pushFace = (vals: Record<string, number>) => {
    if (faceTimer.current) window.clearTimeout(faceTimer.current);
    faceTimer.current = window.setTimeout(() => {
      void playClip({ kind: 'custom', channels: vals, hold_s: 60, ease_s: 0.12, blinks: true })
        .then((r) => setPlot(r.plot)).catch((e) => setStatus(String(e)));
    }, 120);
  };
  const setFaceCh = (k: string, v: number) => { const n = { ...face, [k]: v }; setFace(n); if (faceLive) pushFace(n); };

  const list = useMemo(() => {
    type Row = { name: string; key?: string; sub: string; tuned: boolean; env?: number[] };
    if (!cat) return [] as Row[];
    const f = filter.trim().toLowerCase();
    const rows: Row[] = lib === 'pose'
      ? cat.poses.map((p) => ({ name: p.name, sub: p.group === 'emotion' ? 'Expression' : 'Accent', tuned: !!tuning.poses?.[p.name] }))
      : lib === 'gesture'
        ? cat.gestures.map((g) => ({ name: g.name, sub: `${g.seconds.toFixed(1)} s`, tuned: !!tuning.gestures?.[g.name], env: g.env }))
        : cat.takes.map((t) => ({ name: t.name.replace(/^20260706_/, ''), key: t.name, sub: `${t.seconds.toFixed(1)} s · head ${Math.max(...t.head_range_deg).toFixed(0)}°`, tuned: !!tuning.takes?.[t.name], env: t.env }));
    return rows.filter((r) => !f || r.name.toLowerCase().includes(f));
  }, [cat, lib, filter, tuning]);

  if (err && !cat) {
    return <div className="cc-root"><div className="cc-error">Soul is not reachable: {err}<button type="button" className="cc-btn" onClick={() => void load()}>Retry</button></div></div>;
  }
  if (!cat) return <div className="cc-root"><div className="cc-empty">Loading the library…</div></div>;

  const gInfo = sel?.kind === 'gesture' ? cat.gestures.find((g) => g.name === sel.name) : undefined;
  const tInfo = sel?.kind === 'take' ? cat.takes.find((t) => t.name === sel.name) : undefined;
  const ge = sel?.kind === 'gesture' ? gestE(sel.name) : null;
  const pe = sel?.kind === 'pose' ? poseE(sel.name) : null;
  const te = sel?.kind === 'take' ? takeE(sel.name) : null;
  const clipEntry = ge ?? te;
  const full = gInfo?.seconds ?? tInfo?.seconds ?? 0;
  const trim: [number, number] = (clipEntry?.trim as [number, number]) ?? [0, 0];
  const kept = (trim[1] > 0 ? trim[1] : full) - trim[0];
  const keys: HeadKey[] = ge?.head ?? [];
  const headDur = Math.max(kept || 2, ...keys.map((k) => k.t + 0.3));
  const setTrim = (t: [number, number]) => {
    if (!sel) return;
    const isFull = t[0] <= 0.001 && t[1] <= 0.001;
    const tr = isFull ? undefined : t;
    if (sel.kind === 'gesture' && ge) setGest(sel.name, { ...ge, trim: tr });
    if (sel.kind === 'take' && te) setTakeE(sel.name, { ...te, trim: tr });
  };
  const removeTuning = () => {
    if (!sel) return;
    const key = sel.kind === 'pose' ? 'poses' : sel.kind === 'gesture' ? 'gestures' : 'takes';
    const m = { ...(tuning[key] ?? {}) } as Record<string, unknown>; delete m[sel.name];
    setTuning({ ...tuning, [key]: m });
  };
  const tuned = !!sel && !!(sel.kind === 'pose' ? tuning.poses?.[sel.name] : sel.kind === 'gesture' ? tuning.gestures?.[sel.name] : tuning.takes?.[sel.name]);
  const editorPlayhead = playhead != null ? Math.max(0, playhead - (sel?.kind === 'gesture' ? 0.1 : 0)) * (ge?.speed ?? 1) : null;

  return (
    <div className="cc-root">
      <header className="cc-top">
        <div className="cc-brand"><strong>Control center</strong><span>Expressions, gestures and Live Link takes</span></div>
        <span className="cc-grow" />
        <Toggle on={hold} onChange={(v) => void toggleHold(v)} label="Hold idle beats" />
        <button type="button" className="cc-btn" onClick={() => void stop()}>Face to rest</button>
        {dirty && <button type="button" className="cc-btn ghost" onClick={() => setTuning({ ...JSON.parse(savedJson), speech })}>Revert</button>}
        <button type="button" className={`cc-btn save${dirty ? ' dirty' : ''}`} disabled={!dirty} onClick={() => void save()}>
          {dirty ? 'Save changes' : 'All saved'}
        </button>
      </header>

      <div className="cc-main">
        <aside className="cc-panel cc-lib">
          <Seg value={lib} onChange={(v) => { setLib(v); setFilter(''); }} options={[['gesture', 'Gestures'], ['pose', 'Expressions'], ['take', 'Takes']]} />
          <input className="cc-input" placeholder="Search" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="cc-list">
            {list.map((r) => {
              const key = r.key ?? r.name;
              const on = sel?.kind === lib && sel.name === key;
              return (
                <div key={key} className={`cc-item${on ? ' on' : ''}`}
                  onClick={() => { setSel({ kind: lib, name: key }); setBlinks(lib !== 'take'); if (lib === 'pose' && tab === 'curves') setTab('curves'); }}
                  onDoubleClick={() => void play({ kind: lib, name: key })}>
                  <div className="cc-item-t">
                    <span className="cc-item-n">{r.name}</span>
                    <span className="cc-item-s">{r.sub}</span>
                  </div>
                  {r.tuned && <span className="cc-dot-tuned" title="Tuned" />}
                  {r.env && <Spark env={r.env} />}
                </div>
              );
            })}
          </div>
          <div className="cc-foot">Double-click to play</div>
        </aside>

        <section className="cc-work">
          {!sel ? (
            <div className="cc-welcome">
              <h2>Pick something to work on</h2>
              <p>Gestures and takes show a timeline you can trim. Every clip has its channels to rebalance, head movement to add, and a feel to adjust. Save applies your changes to her everyday expressions.</p>
            </div>
          ) : (
            <>
              <div className="cc-clip-head">
                <div>
                  <h2>{sel.kind === 'take' ? sel.name.replace(/^20260706_/, '') : sel.name}</h2>
                  <span className="cc-meta">
                    {sel.kind === 'pose' ? 'Held expression' : sel.kind === 'gesture' ? 'Gesture' : 'Raw Live Link take'}
                    {full > 0 && ` · ${kept.toFixed(2)} s${kept < full - 0.01 ? ` of ${full.toFixed(2)} s` : ''}`}
                    {tuned && ' · tuned'}
                  </span>
                </div>
                <span className="cc-grow" />
                <div className="cc-transport">
                  <button type="button" className="cc-btn play" onClick={() => void play()}>{playing ? 'Play again' : 'Play'}</button>
                  <button type="button" className="cc-btn ghost" onClick={() => void play(sel, true)}>Original</button>
                  <button type="button" className={`cc-chip${loop ? ' on' : ''}`} onClick={() => setLoop(!loop)}>{sel.kind === 'pose' ? 'Hold' : 'Loop'}</button>
                  <button type="button" className={`cc-chip${blinks ? ' on' : ''}`} onClick={() => setBlinks(!blinks)}>Blinks</button>
                  <button type="button" className={`cc-chip${mirror ? ' on' : ''}`} onClick={() => setMirror(!mirror)}>Mirror</button>
                </div>
              </div>

              {sel.kind !== 'pose' && (gInfo || tInfo) && (
                <div className="cc-panel cc-pad">
                  <div className="cc-row">
                    <span className="cc-label">Trim</span>
                    <span className="cc-meta">Keep {trim[0].toFixed(2)} s to {(trim[1] > 0 ? trim[1] : full).toFixed(2)} s</span>
                    <span className="cc-grow" />
                    <button type="button" className="cc-btn ghost sm" onClick={() => setTrim((gInfo ?? tInfo)!.auto_trim)}>Trim to the motion</button>
                    {(trim[0] > 0 || trim[1] > 0) && <button type="button" className="cc-btn ghost sm" onClick={() => setTrim([0, 0])}>Full clip</button>}
                  </div>
                  <TrimTimeline env={(gInfo ?? tInfo)!.env} seconds={full} trim={trim} onChange={setTrim}
                    playhead={playhead != null ? Math.max(0, playhead - (sel.kind === 'gesture' ? 0.1 : 0)) * (ge?.speed ?? 1) : null} />
                </div>
              )}

              <div className="cc-panel cc-pad cc-grow-panel">
                <div className="cc-row">
                  <Seg value={tab} onChange={setTab} options={[['curves', 'Channels'], ['head', 'Head'], ['feel', 'Feel']]} />
                  <span className="cc-grow" />
                  {tuned && <button type="button" className="cc-link" onClick={removeTuning}>Remove all tuning for this clip</button>}
                </div>

                {tab === 'curves' && (
                  <>
                    {(ge || te) && (
                      <Slider label="Smoothing" value={(clipEntry?.smooth as number) ?? 0} min={0} max={0.15} step={0.005}
                        fmt={(v) => (v ? `${Math.round(v * 1000)} ms` : 'off')} reset={0}
                        hint="Softens jitter in the captured curves (Gaussian, in milliseconds)"
                        onChange={(v) => { if (ge) setGest(sel.name, { ...ge, smooth: v || undefined }); if (te) setTakeE(sel.name, { ...te, smooth: v || undefined }); }} />
                    )}
                    <ChannelEditor peaks={peaks} plot={plot}
                      gains={(pe?.channels ?? ge?.channels ?? te?.channels) ?? {}}
                      onChange={(g) => {
                        const ch = Object.keys(g).length ? g : undefined;
                        if (pe) setPose(sel.name, { ...pe, channels: ch });
                        if (ge) setGest(sel.name, { ...ge, channels: ch });
                        if (te) setTakeE(sel.name, { ...te, channels: ch });
                      }} />
                  </>
                )}

                {tab === 'head' && pe && (
                  <div className="cc-stack">
                    <p className="cc-note">A head pose held while this expression shows, in degrees. Shy might look down and tilt; thoughtful might look up and away.</p>
                    {(['yaw', 'pitch', 'roll'] as const).map((a) => (
                      <Slider key={a} label={{ yaw: 'Turn (yaw)', pitch: 'Nod (pitch)', roll: 'Tilt (roll)' }[a]} value={pe.head?.[a] ?? 0} min={-20} max={20} step={0.5}
                        fmt={(v) => `${v.toFixed(1)}°`} reset={0} onChange={(v) => setPose(sel.name, { ...pe, head: { ...(pe.head ?? {}), [a]: v } })} />
                    ))}
                  </div>
                )}
                {tab === 'head' && ge && (
                  <div className="cc-stack">
                    <div className="cc-row">
                      <button type="button" className="cc-btn ghost sm" onClick={() => void (async () => {
                        try {
                          const r = await takeHead(sel.name, takeConv.gain, takeConv.sign);
                          setGest(sel.name, { ...ge, head_track: r.head_track });
                          setStatus(`Head motion from ${r.take}: turn ${r.range_deg[0]}°, nod ${r.range_deg[1]}°, tilt ${r.range_deg[2]}°`);
                        } catch (e) { setStatus(String(e)); }
                      })()}>Use the head motion from the capture</button>
                      {ge.head_track && <button type="button" className="cc-btn ghost sm" onClick={() => setGest(sel.name, { ...ge, head_track: null })}>Remove captured motion</button>}
                      {keys.length > 0 && <button type="button" className="cc-btn ghost sm" onClick={() => setGest(sel.name, { ...ge, head: [] })}>Clear keys</button>}
                    </div>
                    <HeadTrackEditor keys={keys} track={ge.head_track} duration={headDur} range={20} playhead={editorPlayhead}
                      onChange={(k) => setGest(sel.name, { ...ge, head: k })} />
                    <div className="cc-row">
                      <span className="cc-meta">Add a move at</span>
                      <input className="cc-input num" type="number" step={0.1} min={0} value={presetAt} onChange={(e) => setPresetAt(parseFloat(e.target.value) || 0)} />
                      <span className="cc-meta">s</span>
                      {PRESETS.map((p) => (
                        <button key={p} type="button" className="cc-chip" onClick={() => {
                          const base = keys.length ? evalKeys(keys, presetAt) : [0, 0, 0] as [number, number, number];
                          const add = presetKeys(p, presetAt, base);
                          const end = add[add.length - 1].t;
                          const keep = keys.filter((k) => k.t < presetAt - 1e-3 || k.t > end + 1e-3);
                          setGest(sel.name, { ...ge, head: [...keep, ...add].sort((a, b) => a.t - b.t) });
                        }}>{p}</button>
                      ))}
                    </div>
                  </div>
                )}
                {tab === 'head' && te && (
                  <div className="cc-stack">
                    <Toggle on={headOn} onChange={setHeadOn} label="Play the captured head motion" />
                    <p className="cc-note">How the phone's head rotation maps onto her. Used here and when a gesture takes its capture's head motion. Saved with the tuning.</p>
                    <Slider label="Strength" value={takeConv.gain} min={0} max={2} step={0.05} fmt={pct} reset={1}
                      onChange={(v) => setTuning({ ...tuning, take_head: { ...takeConv, gain: v } })} />
                    <div className="cc-row">
                      {(['turn', 'nod', 'tilt'] as const).map((a, i) => (
                        <button key={a} type="button" className={`cc-chip${takeConv.sign[i] < 0 ? ' on' : ''}`} onClick={() => {
                          const s = [...takeConv.sign] as [number, number, number]; s[i] = -s[i];
                          setTuning({ ...tuning, take_head: { ...takeConv, sign: s } });
                        }}>Reverse {a}</button>
                      ))}
                    </div>
                  </div>
                )}

                {tab === 'feel' && (
                  <div className="cc-stack">
                    {pe && <>
                      <Slider label="Intensity" value={pe.intensity ?? 1} min={0} max={1.6} step={0.05} fmt={pct} reset={1} onChange={(v) => setPose(sel.name, { ...pe, intensity: v })} />
                      <Slider label="Preview hold" value={holdS} min={0.5} max={10} step={0.5} fmt={(v) => `${v} s`} onChange={setHoldS} />
                    </>}
                    {ge && <>
                      <Slider label="Intensity" value={ge.intensity ?? 1} min={0} max={1.6} step={0.05} fmt={pct} reset={1} onChange={(v) => setGest(sel.name, { ...ge, intensity: v })} />
                      <Slider label="Speed" value={ge.speed ?? 1} min={0.5} max={1.8} step={0.05} fmt={(v) => `${v.toFixed(2)}x`} reset={1} onChange={(v) => setGest(sel.name, { ...ge, speed: v })} />
                    </>}
                    {te && <p className="cc-note">Takes play as captured. Trim them, rebalance channels and smooth them here; to change her everyday behaviour, tune the gesture or expression built from the take.</p>}
                  </div>
                )}

                <div className="cc-overview">
                  <span className="cc-label">As played</span>
                  <CurvePlot plot={plot} playhead={playhead} />
                </div>
              </div>
            </>
          )}
        </section>

        <aside className="cc-side">
          <PresencePanel onStatus={setStatus} />

          <div className="cc-panel cc-pad">
            <span className="cc-label">While she talks</span>
            <Seg value={sm.mode} onChange={(m) => updateSpeech({ ...speech, mode: m })} options={SPEECH_MODES} />
            <p className="cc-note">{SPEECH_NOTE[sm.mode]}</p>
            {sm.mode === 'blend' && <>
              <Slider label="Jaw and lips shape" value={sm.jaw} min={0} max={1} step={0.05} fmt={pct} reset={0.15}
                hint="Share of the expression on jaw open, lips closing, rounding" onChange={(v) => updateSpeech({ ...speech, mode: 'blend', jaw: v })} />
              <Slider label="Smile and frown" value={sm.lips} min={0} max={1} step={0.05} fmt={pct} reset={0.5}
                hint="Share of the expression on smile, frown, dimple, stretch" onChange={(v) => updateSpeech({ ...speech, mode: 'blend', lips: v })} />
            </>}
            {(sm.mode === 'additive' || sm.mode === 'split') && <>
              <Slider label="Jaw" value={sm.jaw_mix} min={0} max={1} step={0.05} fmt={pct} reset={0.2} onChange={(v) => updateSpeech({ ...speech, jaw_mix: v })} />
              <Slider label="Jaw in surprise" value={sm.surprise_jaw} min={0} max={1} step={0.05} fmt={pct} reset={0.45} onChange={(v) => updateSpeech({ ...speech, surprise_jaw: v })} />
              <Slider label="Mouth stretch" value={sm.mouth_mix} min={0} max={1} step={0.05} fmt={pct} reset={0.55} onChange={(v) => updateSpeech({ ...speech, mouth_mix: v })} />
              <Slider label="Lip corners" value={sm.lip_mix} min={0} max={1} step={0.05} fmt={pct} reset={0.45} onChange={(v) => updateSpeech({ ...speech, lip_mix: v })} />
            </>}
            <div className="cc-talk">
              <textarea className="cc-input" rows={2} value={line} onChange={(e) => setLine(e.target.value)} />
              <div className="cc-row">
                <select className="cc-input" value={mood} onChange={(e) => setMood(e.target.value)}>
                  {cat.poses.filter((p) => p.group === 'emotion').map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                </select>
                <button type="button" className="cc-btn play sm" onClick={() => { talk(line, mood); setStatus(`Talk test: ${mood}`); }}>Speak</button>
              </div>
            </div>
          </div>

          <div className="cc-panel cc-pad">
            <div className="cc-row"><span className="cc-label">Neck posture</span><span className="cc-grow" />
              <button type="button" className="cc-link" onClick={() => sendNeck({ ...neck, yaw: 0, pitch: 0, roll: 0 })}>Reset</button></div>
            {(['yaw', 'pitch', 'roll'] as const).map((a) => (
              <Slider key={a} label={{ yaw: 'Turn', pitch: 'Nod', roll: 'Tilt' }[a]} value={neck[a]} min={-30} max={30} step={0.5}
                fmt={(v) => `${v.toFixed(1)}°`} reset={0} onChange={(v) => sendNeck({ ...neck, [a]: v })} />
            ))}
            <Slider label="Ease" value={neck.blend} min={0.05} max={2} step={0.05} fmt={(v) => `${v.toFixed(2)} s`}
              onChange={(v) => { const n = { ...neck, blend: v }; setNeck(n); neckRef.current = n; }} />
          </div>

          <div className="cc-panel cc-pad">
            <span className="cc-label">Body</span>
            {(['doIdle', 'doTalking', 'doAction', 'doGesture'] as const).map((ev) => (
              <div className="cc-row" key={ev}>
                <select className="cc-input" value={body[ev]} onChange={(e) => setBody({ ...body, [ev]: parseInt(e.target.value, 10) })}>
                  {cat.body[ev].map((c, i) => <option key={c} value={i}>{c.replace(/^(Char_|AM_)/, '').replace(/_/g, ' ')}</option>)}
                </select>
                <button type="button" className="cc-btn ghost sm" onClick={() => {
                  const field = { doIdle: 'idleNum', doTalking: 'talkNum', doAction: 'actionNum', doGesture: 'gestureNum' }[ev];
                  sendUE({ EventType: ev, [field]: body[ev], ...(ev === 'doTalking' ? { talkTime: 6 } : {}) });
                }}>{{ doIdle: 'Idle', doTalking: 'Talk', doAction: 'Action', doGesture: 'Gesture' }[ev]}</button>
              </div>
            ))}
            <button type="button" className="cc-link" onClick={() => sendUE({ EventType: 'doIdle', idleNum: 0 })}>Back to the home idle</button>
          </div>

          <div className="cc-panel cc-pad">
            <div className="cc-row"><span className="cc-label">Face by hand</span><span className="cc-grow" />
              <Toggle on={faceLive} onChange={(v) => { setFaceLive(v); if (v) pushFace(face); }} label="Live" />
              <button type="button" className="cc-link" onClick={() => { setFace({}); void faceNeutral(); }}>Clear</button></div>
            <div className="cc-facegroups">
              {FACE_GROUPS.map(([g, re]) => (
                <details key={g}>
                  <summary>{g}</summary>
                  {cat.channels.filter((c) => re.test(c)).map((c) => (
                    <Slider key={c} label={c.replace(/^(Eye|Mouth|Brow|Cheek|Nose|Jaw)/, '')} value={face[c] ?? 0} min={0} max={1} step={0.01}
                      fmt={pct} reset={0} onChange={(v) => setFaceCh(c, v)} />
                  ))}
                </details>
              ))}
              <details>
                <summary>Head</summary>
                {['HeadYaw', 'HeadPitch', 'HeadRoll'].map((c) => (
                  <Slider key={c} label={{ HeadYaw: 'Turn', HeadPitch: 'Nod', HeadRoll: 'Tilt' }[c]!} value={face[c] ?? 0} min={-25} max={25} step={0.5}
                    fmt={(v) => `${v.toFixed(1)}°`} reset={0} onChange={(v) => setFaceCh(c, v)} />
                ))}
              </details>
            </div>
          </div>
        </aside>
      </div>
      <footer className="cc-status">{status || (hold ? 'Idle beats are held while you work.' : 'Idle beats are running.')}</footer>
    </div>
  );
}
