// One engine garbage collection at the moments that leave the hair unshaded in the web renderer.
//
// Dressing a character, and coming back after the window was hidden, leave engine objects behind (old groom bindings,
// the previous face animation instance) that only go at the engine's periodic collection, up to 61 s later; until then
// the hair is flat, bright and unshaded (UnclawWeb, Obsidian "Unclaw Web - Hair Shading Late After Load (GC)"). The
// engine already collects 1.5 s after each appearance ack and after a paused tab resumes; this covers the rest from the
// app side by sending {"__settleGC":1} (handled in the engine's PixelStreaming2WebInput, 3 s minimum between runs):
//   - a few seconds after characterReady, once the app's own dressing steps have gone out;
//   - when the window comes back after being hidden (visibility) or out of focus for a while.
// Web renderer only; the native stream never sees it.

type Emit = (descriptor: Record<string, unknown>) => void;

const AFTER_READY_MS = 4000;
const AWAY_MS = 20000;

const isWeb = () => window.electronAPI?.renderer === 'web';

let emit: Emit | null = null;
let readyTimer: number | null = null;
let awaySince = 0;

function request(): void {
  if (!emit || !isWeb()) return;
  emit({ __settleGC: 1 });
  if (import.meta.env.DEV) console.debug('[settleGC] requested');
}

/** A character finished loading: collect once the dressing that follows has had time to go out. */
export function settleAfterCharacterReady(): void {
  if (!isWeb()) return;
  if (readyTimer !== null) window.clearTimeout(readyTimer);
  readyTimer = window.setTimeout(() => { readyTimer = null; request(); }, AFTER_READY_MS);
}

/** Connect to the engine and watch the window. Returns a cleanup. */
export function startSettleGC(e: Emit): () => void {
  emit = e;
  if (!isWeb()) return () => { emit = null; };
  const away = () => { if (!awaySince) awaySince = Date.now(); };
  const back = () => {
    if (awaySince && Date.now() - awaySince >= AWAY_MS) request();
    awaySince = 0;
  };
  const onVis = () => (document.visibilityState === 'hidden' ? away() : back());
  window.addEventListener('blur', away);
  window.addEventListener('focus', back);
  document.addEventListener('visibilitychange', onVis);
  return () => {
    emit = null;
    window.removeEventListener('blur', away);
    window.removeEventListener('focus', back);
    document.removeEventListener('visibilitychange', onVis);
  };
}
