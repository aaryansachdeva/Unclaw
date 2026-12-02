// Head movement editor for a gesture: keyframes (seconds, degrees) on a timeline, smoothstep between keys, drawn
// over the imported take track (dashed) and the result (solid). Click empty space to add a key on the active axis,
// drag a key to move it (time and value), double-click a key to delete it.
import { useEffect, useRef, useState } from 'react';
import { useWidth } from './useWidth';
import { evalKeys, evalTrack, type HeadKey, type HeadTrack } from './api';

export const AXES = ['yaw', 'pitch', 'roll'] as const;
export type Axis = typeof AXES[number];
export const AXIS_COLOR: Record<Axis, string> = { yaw: '#8fa6c9', pitch: '#9cbf9a', roll: '#d1b48a' };   // desaturated data colours

const H = 210, PAD_L = 34, PAD_R = 10, PAD_T = 10, PAD_B = 22;

interface Props {
  keys: HeadKey[];
  track?: HeadTrack | null;
  duration: number;           // seconds shown (clip length at speed 1)
  range: number;              // +- degrees shown
  playhead?: number | null;   // seconds, while playing
  onChange: (keys: HeadKey[]) => void;
}

export function HeadTrackEditor({ keys, track, duration, range, playhead, onChange }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box);
  const [axis, setAxis] = useState<Axis>('pitch');
  const [drag, setDrag] = useState<number | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const dur = Math.max(0.5, duration);
  const x = (t: number) => PAD_L + (t / dur) * (W - PAD_L - PAD_R);
  const y = (v: number) => PAD_T + (1 - (v + range) / (2 * range)) * (H - PAD_T - PAD_B);
  const tAt = (px: number) => Math.min(dur, Math.max(0, ((px - PAD_L) / (W - PAD_L - PAD_R)) * dur));
  const vAt = (py: number) => Math.max(-range, Math.min(range, (1 - (py - PAD_T) / (H - PAD_T - PAD_B)) * 2 * range - range));
  const ai = AXES.indexOf(axis);

  useEffect(() => {
    const c = ref.current; if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = W * dpr; c.height = H * dpr;
    const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    // grid
    g.strokeStyle = 'rgba(255,255,255,0.07)'; g.lineWidth = 1; g.font = '10px system-ui'; g.fillStyle = 'rgba(255,255,255,0.4)';
    for (let v = -range; v <= range + 1e-6; v += range / 2) {
      g.beginPath(); g.moveTo(PAD_L, y(v)); g.lineTo(W - PAD_R, y(v)); g.stroke();
      g.fillText(`${Math.round(v)}°`, 2, y(v) + 3);
    }
    const step = dur > 6 ? 1 : 0.5;
    for (let t = 0; t <= dur + 1e-6; t += step) {
      g.beginPath(); g.moveTo(x(t), PAD_T); g.lineTo(x(t), H - PAD_B); g.stroke();
      g.fillText(`${t.toFixed(step < 1 ? 1 : 0)}s`, x(t) - 8, H - 6);
    }
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.beginPath(); g.moveTo(PAD_L, y(0)); g.lineTo(W - PAD_R, y(0)); g.stroke();
    // curves
    const N = 240;
    AXES.forEach((a, j) => {
      const active = a === axis;
      if (track && track.yaw.length) {
        g.setLineDash([4, 4]); g.strokeStyle = AXIS_COLOR[a]; g.globalAlpha = active ? 0.55 : 0.25; g.lineWidth = 1;
        g.beginPath();
        for (let i = 0; i <= N; i++) { const t = (i / N) * dur; const v = evalTrack(track, t)[j]; i ? g.lineTo(x(t), y(v)) : g.moveTo(x(t), y(v)); }
        g.stroke(); g.setLineDash([]);
      }
      g.strokeStyle = AXIS_COLOR[a]; g.globalAlpha = active ? 1 : 0.4; g.lineWidth = active ? 2 : 1.25;
      g.beginPath();
      for (let i = 0; i <= N; i++) {
        const t = (i / N) * dur;
        const v = (keys.length ? evalKeys(keys, t)[j] : 0) + evalTrack(track, t)[j];
        i ? g.lineTo(x(t), y(v)) : g.moveTo(x(t), y(v));
      }
      g.stroke(); g.globalAlpha = 1;
    });
    // keys on the active axis
    keys.forEach((k, i) => {
      const v = [k.yaw, k.pitch, k.roll][ai];
      g.fillStyle = i === sel ? '#ffffff' : AXIS_COLOR[axis];
      g.beginPath(); g.arc(x(k.t), y(v), i === sel ? 5.5 : 4.5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 1; g.stroke();
    });
    if (playhead != null && playhead >= 0 && playhead <= dur) {
      g.strokeStyle = '#c44444'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x(playhead), PAD_T); g.lineTo(x(playhead), H - PAD_B); g.stroke();
    }
  }, [keys, track, dur, range, axis, sel, playhead, W]); // eslint-disable-line react-hooks/exhaustive-deps

  const hit = (px: number, py: number) => keys.findIndex((k) => Math.hypot(x(k.t) - px, y([k.yaw, k.pitch, k.roll][ai]) - py) < 8);
  const pos = (e: React.MouseEvent) => { const r = ref.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  const onDown = (e: React.MouseEvent) => {
    const [px, py] = pos(e);
    const i = hit(px, py);
    if (i >= 0) { setDrag(i); setSel(i); return; }
    const t = +tAt(px).toFixed(2);
    const base = keys.length ? evalKeys(keys, t) : [0, 0, 0];
    const v = +vAt(py).toFixed(1);
    const nk: HeadKey = { t, yaw: +base[0].toFixed(1), pitch: +base[1].toFixed(1), roll: +base[2].toFixed(1) };
    nk[axis] = v;
    const next = [...keys, nk].sort((a, b) => a.t - b.t);
    onChange(next); setSel(next.indexOf(nk)); setDrag(next.indexOf(nk));
  };
  const onMove = (e: React.MouseEvent) => {
    if (drag == null) return;
    const [px, py] = pos(e);
    const next = keys.map((k, i) => (i === drag ? { ...k, t: +tAt(px).toFixed(2), [axis]: +vAt(py).toFixed(1) } : k));
    onChange(next);
  };
  const onUp = () => {
    if (drag == null) return;
    const k = keys[drag];
    const next = [...keys].sort((a, b) => a.t - b.t);
    setSel(next.indexOf(k)); setDrag(null); onChange(next);
  };
  const onDouble = (e: React.MouseEvent) => {
    const [px, py] = pos(e); const i = hit(px, py);
    if (i >= 0) { onChange(keys.filter((_, j) => j !== i)); setSel(null); }
  };
  const edit = (i: number, field: keyof HeadKey, value: number) => {
    if (!Number.isFinite(value)) return;
    onChange(keys.map((k, j) => (j === i ? { ...k, [field]: value } : k)).sort((a, b) => a.t - b.t));
  };

  return (
    <div className="cc-head" ref={box}>
      <div className="cc-row">
        {AXES.map((a) => (
          <button key={a} type="button" className={`cc-chip${a === axis ? ' on' : ''}`} style={{ borderColor: a === axis ? AXIS_COLOR[a] : undefined }}
            onClick={() => setAxis(a)}>
            <span className="cc-dot" style={{ background: AXIS_COLOR[a] }} />{a}
          </button>
        ))}
        <span className="cc-hint">Click to add a key on {axis}, drag to move, double-click to delete. Dashed: the captured motion.</span>
      </div>
      <canvas ref={ref} style={{ width: W, height: H }} className="cc-canvas"
        onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp} onDoubleClick={onDouble} />
      {keys.length > 0 && (
        <table className="cc-keys">
          <thead><tr><th>t (s)</th><th>yaw °</th><th>pitch °</th><th>roll °</th><th /></tr></thead>
          <tbody>
            {keys.map((k, i) => (
              <tr key={i} className={i === sel ? 'sel' : ''} onClick={() => setSel(i)}>
                {(['t', 'yaw', 'pitch', 'roll'] as const).map((f) => (
                  <td key={f}><input type="number" step={f === 't' ? 0.05 : 0.5} value={k[f]}
                    onChange={(e) => edit(i, f, parseFloat(e.target.value))} /></td>
                ))}
                <td><button type="button" className="cc-x" onClick={() => onChange(keys.filter((_, j) => j !== i))}>×</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Head move presets, placed at time `t0` (seconds). They start and end on the current curve value at t0, so they
 *  can be stacked on a timeline that already has keys. */
export function presetKeys(name: string, t0: number, base: [number, number, number]): HeadKey[] {
  const k = (dt: number, dy: number, dp: number, dr: number): HeadKey => ({
    t: +(t0 + dt).toFixed(2), yaw: +(base[0] + dy).toFixed(1), pitch: +(base[1] + dp).toFixed(1), roll: +(base[2] + dr).toFixed(1),
  });
  switch (name) {
    case 'nod': return [k(0, 0, 0, 0), k(0.25, 0, 6, 0), k(0.6, 0, 0, 0)];
    case 'double nod': return [k(0, 0, 0, 0), k(0.2, 0, 5, 0), k(0.42, 0, 0.5, 0), k(0.62, 0, 4, 0), k(0.9, 0, 0, 0)];
    case 'shake': return [k(0, 0, 0, 0), k(0.2, 6, 0, 0), k(0.45, -6, 0, 0), k(0.7, 4, 0, 0), k(1.0, 0, 0, 0)];
    case 'tilt': return [k(0, 0, 0, 0), k(0.45, 0, 0, 7), k(1.4, 0, 0, 7), k(1.9, 0, 0, 0)];
    case 'look down': return [k(0, 0, 0, 0), k(0.4, 0, 9, 0), k(1.6, 0, 9, 0), k(2.1, 0, 0, 0)];
    case 'look up': return [k(0, 0, 0, 0), k(0.4, 0, -8, 0), k(1.6, 0, -8, 0), k(2.1, 0, 0, 0)];
    case 'look away': return [k(0, 0, 0, 0), k(0.45, 12, -2, 2), k(1.6, 12, -2, 2), k(2.2, 0, 0, 0)];
    case 'head back': return [k(0, 0, 0, 0), k(0.6, 0, -12, 0), k(1.8, 0, -12, 0), k(2.5, 0, 0, 0)];
    default: return [];
  }
}
export const PRESETS = ['nod', 'double nod', 'shake', 'tilt', 'look down', 'look up', 'look away', 'head back'];
