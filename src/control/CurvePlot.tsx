// Inspector plot: the clip's most active blendshape curves (0..1) and its head rotation (degrees), as played.
import { useEffect, useRef } from 'react';
import { useWidth } from './useWidth';
import type { Plot } from './api';
import { AXIS_COLOR } from './HeadTrackEditor';

const HEAD = { HeadYaw: AXIS_COLOR.yaw, HeadPitch: AXIS_COLOR.pitch, HeadRoll: AXIS_COLOR.roll } as Record<string, string>;
const PALETTE = ['#c9a29b', '#a9a3c4', '#9cb7c2', '#c4b98f', '#a3bfa1', '#c6a3b5', '#a7b2c9', '#cdb19a', '#b0c4bc', '#bfae9e'];   // muted data colours

export function CurvePlot({ plot, playhead }: { plot: Plot | null; playhead?: number | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box);
  const shapes = plot ? Object.keys(plot.channels).filter((k) => !HEAD[k]).slice(0, 10) : [];
  const H = 120 + 96;
  useEffect(() => {
    const c = ref.current; if (!c || !plot) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = W * dpr; c.height = H * dpr;
    const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const n = Math.max(...Object.values(plot.channels).map((v) => v.length), 2);
    const dur = n / plot.fps;
    const x = (i: number) => 34 + (i / (n - 1)) * (W - 44);
    const band = (top: number, h: number, lo: number, hi: number, label: string) => {
      g.strokeStyle = 'rgba(255,255,255,0.08)'; g.strokeRect(34, top, W - 44, h);
      g.fillStyle = 'rgba(255,255,255,0.4)'; g.font = '10px system-ui';
      g.fillText(label, 2, top + 10);
      return (v: number) => top + h - ((v - lo) / (hi - lo)) * h;
    };
    const yS = band(4, 112, 0, 1, '0..1');
    shapes.forEach((k, j) => {
      g.strokeStyle = PALETTE[j % PALETTE.length]; g.lineWidth = 1.4; g.beginPath();
      plot.channels[k].forEach((v, i) => (i ? g.lineTo(x(i), yS(v)) : g.moveTo(x(i), yS(v)))); g.stroke();
    });
    const hv = Object.keys(HEAD).flatMap((k) => plot.channels[k] ?? []);
    const r = Math.max(5, Math.ceil(Math.max(...hv.map(Math.abs), 1) / 5) * 5);
    const yH = band(122, 88, -r, r, `±${r}°`);
    g.strokeStyle = 'rgba(255,255,255,0.2)'; g.beginPath(); g.moveTo(34, yH(0)); g.lineTo(W - 10, yH(0)); g.stroke();
    Object.entries(HEAD).forEach(([k, col]) => {
      const v = plot.channels[k]; if (!v) return;
      g.strokeStyle = col; g.lineWidth = 1.6; g.beginPath();
      v.forEach((y, i) => (i ? g.lineTo(x(i), yH(y)) : g.moveTo(x(i), yH(y)))); g.stroke();
    });
    if (playhead != null && playhead <= dur) {
      const px = 34 + (playhead / dur) * (W - 44);
      g.strokeStyle = '#c44444'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(px, 2); g.lineTo(px, H - 2); g.stroke();
    }
  }, [plot, playhead, W]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={box}>
      {!plot && <div className="cc-empty">Play or preview a clip to see its curves.</div>}
      <canvas ref={ref} style={{ width: W, height: H, display: plot ? 'block' : 'none' }} className="cc-canvas" />
      <div className="cc-legend">
        {shapes.map((k, j) => <span key={k}><i style={{ background: PALETTE[j % PALETTE.length] }} />{k}</span>)}
        {Object.entries(HEAD).map(([k, c]) => <span key={k}><i style={{ background: c }} />{k}</span>)}
      </div>
    </div>
  );
}
