// Clip timeline with trim handles: the clip's activity (how far the face is from rest) over its full captured length,
// the kept range bright, the trimmed-away ends dimmed. Drag either handle; the playhead follows playback.
import { useEffect, useRef, useState } from 'react';
import { useWidth } from './useWidth';

const H = 74;

interface Props {
  env: number[];               // activity 0..1 over the full clip
  seconds: number;             // full clip length
  trim: [number, number];      // kept range in seconds (out 0 = end)
  playhead?: number | null;    // seconds from the trim start, while playing
  onChange: (trim: [number, number]) => void;
}

export function TrimTimeline({ env, seconds, trim, playhead, onChange }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const W = useWidth(box);
  const [drag, setDrag] = useState<0 | 1 | null>(null);
  const tin = trim[0], tout = trim[1] > 0 ? trim[1] : seconds;
  const x = (t: number) => 8 + (t / Math.max(seconds, 0.01)) * (W - 16);
  const tAt = (px: number) => Math.min(seconds, Math.max(0, ((px - 8) / (W - 16)) * seconds));

  useEffect(() => {
    const c = ref.current; if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = W * dpr; c.height = H * dpr;
    const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const base = H - 16, top = 8;
    const area = (clipL: number, clipR: number, fill: string) => {
      g.save(); g.beginPath(); g.rect(clipL, 0, clipR - clipL, H); g.clip();
      g.beginPath(); g.moveTo(x(0), base);
      env.forEach((v, i) => g.lineTo(x((i / Math.max(env.length - 1, 1)) * seconds), base - v * (base - top)));
      g.lineTo(x(seconds), base); g.closePath(); g.fillStyle = fill; g.fill(); g.restore();
    };
    area(0, x(tin), 'rgba(212, 206, 199, 0.10)');
    area(x(tout), W, 'rgba(212, 206, 199, 0.10)');
    area(x(tin), x(tout), 'rgba(212, 206, 199, 0.42)');
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, x(tin), H); g.fillRect(x(tout), 0, W - x(tout), H);
    // ticks
    g.fillStyle = 'rgba(163, 156, 149, 0.9)'; g.font = '500 10px "Plus Jakarta Sans", system-ui';
    const step = seconds > 8 ? 2 : seconds > 3 ? 1 : 0.5;
    for (let t = 0; t <= seconds + 1e-6; t += step) g.fillText(`${+t.toFixed(1)}s`, x(t) - 6, H - 2);
    // handles
    for (const [t, i] of [[tin, 0], [tout, 1]] as const) {
      g.fillStyle = drag === i ? '#fafafa' : 'rgba(250, 250, 250, 0.85)';
      g.fillRect(x(t) - 1, top - 4, 2, base - top + 8);
      g.beginPath(); g.roundRect(x(t) - 5, base / 2 - 2, 10, 18, 3); g.fill();
    }
    if (playhead != null) {
      const p = tin + playhead;
      if (p >= tin && p <= tout) { g.fillStyle = '#c44444'; g.fillRect(x(p) - 1, top - 4, 2, base - top + 8); }
    }
  }, [env, seconds, tin, tout, playhead, drag, W]); // eslint-disable-line react-hooks/exhaustive-deps

  const px = (e: React.MouseEvent) => e.clientX - ref.current!.getBoundingClientRect().left;
  const down = (e: React.MouseEvent) => {
    const p = px(e);
    setDrag(Math.abs(p - x(tin)) <= Math.abs(p - x(tout)) ? 0 : 1);
  };
  const move = (e: React.MouseEvent) => {
    if (drag === null) return;
    const t = +tAt(px(e)).toFixed(2);
    if (drag === 0) onChange([Math.min(t, tout - 0.2), trim[1]]);
    else onChange([tin, t >= seconds - 0.02 ? 0 : Math.max(t, tin + 0.2)]);
  };
  return (
    <div ref={box} className="cc-trim">
      <canvas ref={ref} style={{ width: W, height: H }} onMouseDown={down} onMouseMove={move}
        onMouseUp={() => setDrag(null)} onMouseLeave={() => setDrag(null)} />
    </div>
  );
}

/** Tiny activity thumbnail for the library list. */
export function Spark({ env, w = 64, h = 18 }: { env: number[]; w?: number; h?: number }) {
  if (!env.length) return null;
  const pts = env.map((v, i) => `${(i / Math.max(env.length - 1, 1)) * w},${h - v * (h - 2)}`).join(' ');
  return (
    <svg width={w} height={h} className="cc-spark" aria-hidden>
      <polygon points={`0,${h} ${pts} ${w},${h}`} />
    </svg>
  );
}
