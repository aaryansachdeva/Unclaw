// Web renderer mode (UNCLAW_RENDERER=web, 2026-11-30): the character is drawn by the web engine (the UE 5.8
// wasm64 + WebGPU build from UnclawWeb) running inside the app page, instead of a separate Unreal process whose
// frames are shared into the window. Measured idle at matched settings: about half the CPU, memory and energy.
//
// What this module changes in the main process when the mode is on:
//   * SharedArrayBuffer (wasm threads) through Chromium's feature flag. Tested 2026-11-30: the engine runs with
//     crossOriginIsolated false, so the page keeps working without COOP/COEP (remote images, fonts).
//   * The direct-surface frame sharing is switched off (there is no Unreal process to share frames from).
//   * The engine fetches its speech jobs from soul (GET /result/<id>) itself and cannot add soul's token header,
//     so requests to exactly that route on soul's port get it here. The WebSocket carries the token in its URL.
// Soul inherits SOUL_SKIP_UE=1 and does not launch Unreal (run_soul.sh). The preload passes the mode to the page.
import { app, session } from 'electron';

export const WEB_RENDERER = process.env.UNCLAW_RENDERER === 'web';

/** Module top level, before app ready. */
export function configureEarly(): void {
  if (!WEB_RENDERER) return;
  app.commandLine.appendSwitch('enable-features', 'SharedArrayBuffer');
  process.env.UNCLAW_DIRECT_SURFACE = '0';
  process.env.SOUL_SKIP_UE = '1';            // run_soul.sh: no Unreal launch (soul inherits this environment)
  console.log('[web-renderer] on: in-page engine, no Unreal process');
}

/** After app ready. */
export function installSoulResultAuth(getPort: () => number | null, getToken: () => string): void {
  if (!WEB_RENDERER) return;
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://127.0.0.1/*'] }, (details, callback) => {
    const port = getPort(), token = getToken();
    let add = false;
    try {
      const u = new URL(details.url);
      add = !!port && !!token && Number(u.port) === port && u.pathname.startsWith('/result/')
        && details.method === 'GET' && !details.requestHeaders['X-Unclaw-Token'];
    } catch { /* not a URL we handle */ }
    callback({ requestHeaders: add ? { ...details.requestHeaders, 'X-Unclaw-Token': token } : details.requestHeaders });
  });
}
