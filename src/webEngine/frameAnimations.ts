// Web renderer mode: small looping interface animations driven by the engine's frames instead of CSS keyframes.
//
// Why: a looping CSS animation makes Chromium composite the whole window at display rate (60 or 120 Hz), glass blur
// included, on top of the engine's 24 fps. Measured 2026-11-30: the Claws sparkle and glint alone cost about 10% of
// the app's CPU in normal use and about 16 points with the character idle. Updated in the same frames the engine
// already presents (Module.onUeFrame, WebGPUViewport.cpp), the extra cost is a few style writes per frame.
//
// The motion is the CSS keyframes in styles.css (claws-sparkle, claws-glint) evaluated in JS: same durations, delays,
// segment easings and fill. When no engine frame has arrived for a second (boot, engine stopped) a 24 Hz timer
// stands in, so the animation never freezes while the window is visible.
import { onEngineFrame } from './ueRuntime';

type Item = { el: HTMLElement; kind: 'sparkle' | 'glint'; delay: number; start: number };
const items = new Set<Item>();

/** cubic-bezier(x1, y1, x2, y2) easing, solved for y at x (Newton steps, then bisection). */
function bezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) { const e = sx(t) - x; const d = dx(t); if (Math.abs(e) < 1e-5) return sy(t); if (Math.abs(d) < 1e-6) break; t -= e / d; }
    let lo = 0, hi = 1; t = x;
    for (let i = 0; i < 24; i++) { const v = sx(t); if (Math.abs(v - x) < 1e-5) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
    return sy(t);
  };
}
const easeInOut = bezier(0.42, 0, 0.58, 1);
const glintEase = bezier(0.4, 0, 0.2, 1);

// claws-sparkle, 4.1 s: 0 -> 18.2927% grow (scale 0->1, rotate 0->90, opacity 0->1), -> 36.5854% shrink
// (scale 1->0, rotate 90->140, opacity 1->0), then hold hidden. `backwards` fill: hidden during the delay.
const SPARKLE_S = 4.1, S1 = 0.182927, S2 = 0.365854;
function sparkle(it: Item, now: number): void {
  const local = now - it.start - it.delay;
  let scale = 0, rot = 0, op = 0;
  if (local >= 0) {
    const p = (local % SPARKLE_S) / SPARKLE_S;
    if (p < S1) { const u = easeInOut(p / S1); scale = u; rot = 90 * u; op = u; }
    else if (p < S2) { const u = easeInOut((p - S1) / (S2 - S1)); scale = 1 - u; rot = 90 + 50 * u; op = 1 - u; }
    else { rot = 140; }
  }
  it.el.style.transform = `scale(${scale.toFixed(4)}) rotate(${rot.toFixed(2)}deg)`;
  it.el.style.opacity = op.toFixed(4);
}

// claws-glint, 2.6 s: 0 -> 57.6923% translateX 0 -> 40% (cubic-bezier(0.4, 0, 0.2, 1)), then hold.
const GLINT_S = 2.6, G1 = 0.576923;
function glint(it: Item, now: number): void {
  const p = ((now - it.start) % GLINT_S) / GLINT_S;
  const x = p < G1 ? 40 * glintEase(p / G1) : 40;
  it.el.style.transform = `translateX(${x.toFixed(3)}%)`;
}

let lastEngineFrame = 0;
function tick(): void {
  const now = performance.now() / 1000;
  for (const it of items) (it.kind === 'sparkle' ? sparkle : glint)(it, now);
}
onEngineFrame(() => { lastEngineFrame = performance.now(); tick(); });
// Stand-in clock while the engine is not presenting (boot, or stopped) and the window is visible.
window.setInterval(() => {
  if (items.size && !document.hidden && performance.now() - lastEngineFrame > 1000) tick();
}, 1000 / 24);

/** Drives `el` as a Claws sparkle (delay in s, as the CSS animation-delay) or the glint. Returns the unregister. */
export function driveClawsAnimation(el: HTMLElement, kind: 'sparkle' | 'glint', delay = 0): () => void {
  const it: Item = { el, kind, delay, start: performance.now() / 1000 };
  items.add(it);
  (kind === 'sparkle' ? sparkle : glint)(it, it.start);
  return () => { items.delete(it); };
}
