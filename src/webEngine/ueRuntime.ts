// Web renderer mode: boots the Unreal game as the web engine (UE 5.8 wasm64 + WebGPU, built in ~/Documents/UnclawWeb)
// inside this page, draws it into a canvas mounted where the stream used to be, and carries UIInteraction descriptors
// both ways (Module.ueEmitUIInteraction in, window 'ue-response' events out, installed by PixelStreaming2WebInput).
// Ported from UnclawWeb app/web/ueRuntime.ts (the app.unclaw.io build) without the hosted-only parts (CDN pointer,
// loading shim, late prefetch, Safari 32-bit fallback, test beacons).
//
// Engine files and content are fetched from this page's own origin (the engine's worker threads must be
// same-origin): /web/ue_bin/<build>/, /web/dist/ and /staging/. In dev the electron-vite server proxies those paths
// to the sandbox server (electron.vite.config.ts). The engine reaches soul directly on loopback: /ws with the
// token in its URL, /result/<id> with the token header added by the main process (electron/webRenderer.ts).
import { getSoulBaseUrl, getSoulWsUrl } from '../services/soulBase';

type UEModule = Record<string, unknown> & {
  ueEmitUIInteraction?: (d: string) => void;
  ueUIQueue?: string[];
  ueUIPending?: unknown;
  ueResize?: (w: number, h: number) => void;
};

declare global {
  interface Window { Module?: UEModule; }
}

const PROGRAM = 'AudioTestProject02';
const store = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
// Dev overrides (localStorage): unclaw.web.uedir picks another engine build, unclaw.web.ueargs adds engine arguments,
// unclaw.web.cvars adds engine settings, unclaw.web.quality forces a tier.
// The desktop release (UnclawWeb tools/desktop/web_from_native.sh): engine and content built together from the native
// project, verified, then published as web/desktop/current with one rename, so the two always match. The engine is
// the web build plus the per-frame page notification the desktop uses for its interface animations (Module.onUeFrame).
const RELEASE = '/web/desktop/current/';
const BIN_DIR = store('unclaw.web.uedir') || `${RELEASE}ue/`;
const DATA_JS = `${RELEASE}content/${PROGRAM}.data.js`;
const REMOTE = `${RELEASE}content/${PROGRAM}.remote.txt`;

// Render quality: the desktop app's tiers (soul unreal_runtime.py _GRAPHICS_PRESETS) expressed for the web engine.
// The output follows the stage in device pixels (long side capped); the internal render is a percentage of it.
// low (the desktop default) is the configuration measured against native on 2026-11-30.
const QUALITY: Record<string, { cap: number; cvars: string }> = {
  low: { cap: 2560, cvars: 'r.ScreenPercentage=50,r.TSR.History.ScreenPercentage=100' },
  medium: { cap: 2560, cvars: 'r.ScreenPercentage=75,r.TSR.History.ScreenPercentage=100,r.SSS.Quality=2' },
  high: { cap: 2560, cvars: 'r.ScreenPercentage=100,r.SSS.Quality=3,r.Shadow.MaxResolution=2048' },
};
// Set by mountUE from the user's Settings (graphics_quality); unclaw.web.quality in localStorage overrides it in dev.
let qualityName = 'low';
let quality = QUALITY.low;

let canvas: HTMLCanvasElement | null = null;
// Engine frame listeners: called on the main thread after each present (Module.onUeFrame, WebGPUViewport.cpp).
const frameListeners = new Set<() => void>();
/** Runs `cb` after every frame the engine presents. Returns the unsubscribe. */
export function onEngineFrame(cb: () => void): () => void { frameListeners.add(cb); return () => { frameListeners.delete(cb); }; }
let booted = false;
let readyResolve: () => void = () => undefined;
export const ueReady: Promise<void> = new Promise((r) => { readyResolve = r; });

/** Output size for a stage: device pixels, long side capped, both sides aligned down to 16 (the desktop rule). */
function renderSize(cssW: number, cssH: number): [number, number] {
  const dpr = window.devicePixelRatio || 1;
  let w = Math.round(cssW * dpr), h = Math.round(cssH * dpr);
  const longest = Math.max(w, h);
  if (longest > quality.cap) { w = Math.round(w * quality.cap / longest); h = Math.round(h * quality.cap / longest); }
  return [Math.max(64, w - (w % 16)), Math.max(64, h - (h % 16))];
}

function load(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('failed to load ' + src));
    document.body.appendChild(s);
  });
}

/** Mounts the engine canvas into `parent` (moving it there on later calls) and boots the engine once, at the given
 *  quality tier (low | medium | high). The tier is fixed for the life of the page: a change applies on reload. */
export function mountUE(parent: HTMLElement, tier = 'low'): void {
  if (!booted) {
    const name = store('unclaw.web.quality') || tier;
    qualityName = QUALITY[name] ? name : 'low';
    quality = QUALITY[qualityName];
  }
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'canvas';
    Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'cover', display: 'block' });
  }
  if (canvas.parentElement !== parent) parent.appendChild(canvas);
  watchStageSize(parent);
  if (booted) return;
  booted = true;
  bootEngine(parent);
}

// Dynamic render resolution: the render size follows the stage. After boot the canvas belongs to the engine's
// WebGPU worker, so a new size goes through the engine (Module.ueResize); throttled while the size is moving.
let stageObserver: ResizeObserver | null = null;
let lastRenderSize = '';
let resizeTimer = 0;
let lastResizeAt = 0;
function applyStageSize(parent: HTMLElement): void {
  const rect = parent.getBoundingClientRect();
  if (rect.width < 64 || rect.height < 64) return;
  const [w, h] = renderSize(rect.width, rect.height);
  const key = `${w}x${h}`;
  if (key === lastRenderSize) return;
  const resize = window.Module?.ueResize;
  if (!resize) return; // not up yet: boot reads the size itself
  lastRenderSize = key;
  lastResizeAt = performance.now();
  resize(w, h);
  console.log(`[ue] render size ${key} (stage ${Math.round(rect.width)}x${Math.round(rect.height)} css px)`);
}
function watchStageSize(parent: HTMLElement): void {
  const wait = window.setInterval(() => {
    if (window.Module?.ueResize) { window.clearInterval(wait); applyStageSize(parent); }
  }, 500);
  window.setTimeout(() => window.clearInterval(wait), 120000);
  stageObserver?.disconnect();
  stageObserver = new ResizeObserver(() => {
    window.clearTimeout(resizeTimer);
    if (performance.now() - lastResizeAt >= 100) applyStageSize(parent);
    resizeTimer = window.setTimeout(() => applyStageSize(parent), 120);
  });
  stageObserver.observe(parent);
}

function bootEngine(parent: HTMLElement): void {
  if (!canvas) return;
  const rect = parent.getBoundingClientRect();
  const [w, h] = renderSize(rect.width || 600, rect.height || 780);
  canvas.width = w;
  canvas.height = h;
  lastRenderSize = `${w}x${h}`;
  // The P3 canvas decision is made here: the engine's automatic check evaluates script, which this page's CSP forbids.
  const p3 = typeof matchMedia === 'function' && matchMedia('(color-gamut: p3)').matches ? 1 : 0;
  const args = [
    `-ResX=${w}`, `-ResY=${h}`,
    `-SoulHttpUrl=${getSoulBaseUrl()}`, `-SoulWsUrl=${getSoulWsUrl('/ws')}`,
    // unclaw.web.cvars (localStorage, dev): extra engine settings for efficiency experiments, appended to the tier's.
    `-dpcvars=${[quality.cvars, `WebGPU.CanvasP3=${p3}`, store('unclaw.web.cvars')].filter(Boolean).join(',')}`,
    // Lean thread set: every engine thread is a Web Worker with its own wasm instance (about 20 MB each).
    '-WebWorkers=2', '-oversubscriptionratio=1', '-WebNoRTHeartbeat', '-WebNoMediaTicker', '-WebBGPoolThreads=1', '-WebIOThreads=1', '-NoLogThread',
    // Virtual shadow maps (content cooked for them; WebEngine.ini sets the 128-page pool) and the subgroup path they need.
    '-WebGPUVSM', '-WebGPUWaveOps',
    ...(store('unclaw.web.ueargs') || '').split(' ').filter(Boolean),
  ];
  const dataDir = DATA_JS.substring(0, DATA_JS.lastIndexOf('/') + 1);
  window.Module = {
    ueProgramName: PROGRAM,
    canvas,
    arguments: args,
    print: (t: string) => console.log(t),
    printErr: (t: string) => console.log('[stderr] ' + t),
    onExit: (code: number) => console.log('[exit] code ' + code),
    ueRemoteContent: REMOTE,
    onUeFrame: () => { for (const cb of frameListeners) cb(); },
    locateFile: (p: string) => (p.endsWith('.data') ? dataDir + p : BIN_DIR + p),
    // queued until PixelStreaming2WebInput installs the real entry point
    ueUIQueue: [],
    ueEmitUIInteraction(d: string) { (window.Module!.ueUIQueue as string[]).push(d); },
  };
  console.log(`[ue] booting ${PROGRAM} (${qualityName}) at ${w}x${h}: ${args.map((a) => a.replace(/token=[^&\s]+/, 'token=…')).join(' ')}`);
  if (navigator.storage?.persist) void navigator.storage.persist();
  load(DATA_JS).then(() => load(BIN_DIR + PROGRAM + '.js')).catch((e) => console.error('[ue] ' + e));
  // Ready once the engine installs the bridge (it replaces the queueing stub).
  const poll = window.setInterval(() => {
    if (window.Module?.ueUIPending) { window.clearInterval(poll); readyResolve(); }
  }, 250);
}

/** Sends a UIInteraction descriptor (object or JSON string) to the engine. */
export function emitUIInteraction(descriptor: unknown): void {
  window.Module?.ueEmitUIInteraction?.(typeof descriptor === 'string' ? descriptor : JSON.stringify(descriptor));
}
