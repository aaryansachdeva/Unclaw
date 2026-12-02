// Per-channel editing for one clip: every blendshape the clip uses (strongest first), its curve as played, and a
// gain (0 = off, 1 = as captured, up to 2x). With "Link left and right", moving one side moves its mirror too.
import { useState } from 'react';
import type { Gains, Plot } from './api';

const PAIRS: [string, string][] = [];
for (const base of ['EyeBlink', 'EyeLookDown', 'EyeLookIn', 'EyeLookOut', 'EyeLookUp', 'EyeSquint', 'EyeWide', 'MouthSmile',
  'MouthFrown', 'MouthDimple', 'MouthStretch', 'MouthPress', 'MouthLowerDown', 'MouthUpperUp', 'BrowDown', 'BrowOuterUp',
  'CheekSquint', 'NoseSneer']) PAIRS.push([`${base}Left`, `${base}Right`]);
PAIRS.push(['JawLeft', 'JawRight'], ['MouthLeft', 'MouthRight']);
const MIRROR: Record<string, string> = {};
for (const [a, b] of PAIRS) { MIRROR[a] = b; MIRROR[b] = a; }

function Curve({ v, w = 150, h = 26 }: { v?: number[]; w?: number; h?: number }) {
  if (!v || v.length < 2) return <svg width={w} height={h} className="cc-curve" />;
  const pts = v.map((y, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(h - 1 - Math.min(1, Math.max(0, y)) * (h - 2)).toFixed(1)}`).join(' ');
  return <svg width={w} height={h} className="cc-curve"><polyline points={pts} /></svg>;
}

interface Props {
  peaks: Record<string, number>;   // the clip's own channels (before tuning) -> peak
  plot: Plot | null;               // as played (after tuning)
  gains: Gains;
  onChange: (g: Gains) => void;
}

export function ChannelEditor({ peaks, plot, gains, onChange }: Props) {
  const [link, setLink] = useState(true);
  const names = Object.keys(peaks);
  const set = (name: string, v: number) => {
    const next = { ...gains, [name]: v };
    const m = MIRROR[name];
    if (link && m && m in peaks) next[m] = v;
    for (const k of Object.keys(next)) if (Math.abs(next[k] - 1) < 1e-3) delete next[k];
    onChange(next);
  };
  if (!names.length) return <div className="cc-empty">No active channels.</div>;
  return (
    <div className="cc-chan">
      <div className="cc-row">
        <label className="cc-check"><input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} />Link left and right</label>
        <span className="cc-grow" />
        {Object.keys(gains).length > 0 && <button type="button" className="cc-link" onClick={() => onChange({})}>Reset all channels</button>}
      </div>
      <div className="cc-chan-list">
        {names.map((n) => {
          const g = gains[n] ?? 1;
          return (
            <div key={n} className={`cc-chan-row${g !== 1 ? ' edited' : ''}`}>
              <span className="cc-chan-n" title={n}>{n}</span>
              <Curve v={plot?.channels[n]} />
              <span className="cc-chan-pk">{peaks[n].toFixed(2)}</span>
              <input type="range" min={0} max={2} step={0.05} value={g} onChange={(e) => set(n, parseFloat(e.target.value))}
                onDoubleClick={() => set(n, 1)} />
              <span className="cc-chan-g">{Math.round(g * 100)}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
