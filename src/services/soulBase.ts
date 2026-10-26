// Single source of truth for the URLs every service module uses to
// talk to soul + the signalling server. Replaces the ~15 copies of
// `const SOUL_URL = 'http://127.0.0.1:8765'` that used to sit at the
// top of each service file, those couldn't follow soul's switch to
// OS-picked dynamic ports (port 0 → soul picks → renderer needs to
// learn the actual port via IPC).
//
// Initialization order:
//   1. App.tsx awaits `initSoulBase()` BEFORE mounting the
//      pixel-streaming hook or any service that builds a soul URL.
//   2. initSoulBase queries the supervisor (which already has the
//      ports from soul's [ports] banner OR ports.json fallback) and
//      caches them at module scope. Returns immediately if the
//      cache is already populated.
//   3. Every getSoulBaseUrl() / getSignallingPlayerUrl() call returns
//      from the cache synchronously, no per-request IPC.
//
// Restart safety: if soul respawns mid-session, supervisor.startSoul
// resets livePorts to null and re-fires 'soul:ports' once the new
// banner arrives. App-level code that subscribes to 'soul:ports' via
// `subscribeSoulPorts` will get the new mapping and can refresh its
// own URL cache.

// SoulPorts is a GLOBAL interface declared in src/env.d.ts (a declaration
// file, not a module — importing from it was a type error the bundler
// happened to erase). Global interfaces are referenced by bare name.

const FALLBACK_PORTS: SoulPorts = {
  // Legacy defaults. Only hit when the IPC bridge isn't available
  // (test harness, very early boot before initSoulBase resolved). In
  // a normal run these are immediately overwritten on the first
  // window.electronAPI.soul.getPorts() resolution.
  http: 8765,
  signallingStreamer: 8888,
  signallingPlayer: 8080,
};

let cached: SoulPorts | null = null;
let initPromise: Promise<SoulPorts> | null = null;

// ---------------------------------------------------------------------------
// Soul auth (security audit 2026-10-26). Soul refuses every route except
// /health without its per-launch token: header X-Unclaw-Token on HTTP, query
// token= on WebSockets. This module is the ONE place the renderer attaches
// it: window.fetch is wrapped (installSoulFetchAuth) so every existing
// fetch to soul's base URL carries the header, and the WS URL getters below
// append the query. The token comes from the main process over IPC
// (soul:getToken) and changes whenever soul restarts.
let token = '';
let tokenPromise: Promise<string> | null = null;

export async function refreshSoulToken(): Promise<string> {
  if (tokenPromise) return tokenPromise;
  const api = readWindowElectronAPI();
  if (!api?.soul?.getToken) return token;
  tokenPromise = (async () => {
    try {
      token = (await api.soul.getToken()) || '';
    } catch {
      /* keep the last token */
    } finally {
      tokenPromise = null;
    }
    return token;
  })();
  return tokenPromise;
}

/** Current soul token, '' before init. Synchronous for URL builders. */
export function getSoulToken(): string {
  return token;
}

/** The auth header for a soul request, loading the token first if needed.
 *  window.fetch already attaches it to soul URLs; use this when building a
 *  request some other way. */
export async function soulAuthHeaders(): Promise<Record<string, string>> {
  if (!token) await refreshSoulToken();
  return token ? { 'X-Unclaw-Token': token } : {};
}

function withTokenQuery(url: string): string {
  if (!token) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}token=${encodeURIComponent(token)}`;
}

function isSoulHttpUrl(raw: string): boolean {
  if (!cached) return false;
  try {
    const u = new URL(raw, window.location.href);
    return u.protocol === 'http:'
      && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
      && Number(u.port) === cached.http;
  } catch {
    return false;
  }
}

let fetchWrapped = false;
/** Wrap window.fetch once so requests to soul get the token header. A 401
 *  (soul restarted with a new token) refreshes the token and retries once. */
function installSoulFetchAuth(): void {
  if (fetchWrapped || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  fetchWrapped = true;
  const orig = window.fetch.bind(window);
  const send = (input: RequestInfo | URL, init: RequestInit | undefined): Promise<Response> => {
    const headers = new Headers(init?.headers
      ?? (input instanceof Request ? input.headers : undefined));
    if (token) headers.set('X-Unclaw-Token', token);
    return orig(input, { ...init, headers });
  };
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input
      : input instanceof URL ? input.toString() : input.url;
    // A loopback request made before the port cache hydrated: hydrate first
    // so it can be recognised (and authenticated) as a soul call.
    if (!cached && /^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(url)) {
      await initSoulBase();
    }
    if (!isSoulHttpUrl(url)) return orig(input, init);
    if (!token) await refreshSoulToken();
    const res = await send(input, init);
    // Only retry when the body can be replayed (strings, FormData, Blobs,
    // no body). A stream body has been consumed.
    const replayable = !init?.body || typeof init.body === 'string'
      || init.body instanceof FormData || init.body instanceof Blob
      || init.body instanceof URLSearchParams || init.body instanceof ArrayBuffer;
    if (res.status === 401 && replayable && !(input instanceof Request)) {
      const before = token;
      await refreshSoulToken();
      if (token && token !== before) return send(input, init);
    }
    return res;
  }) as typeof window.fetch;
}

function readWindowElectronAPI(): typeof window.electronAPI | null {
  if (typeof window === 'undefined') return null;
  return window.electronAPI ?? null;
}

/** Resolve soul's live ports via IPC and cache for synchronous getters.
 *  Idempotent, calling concurrently returns the same in-flight
 *  promise. Defensive, non-Electron environments (Vite preview, unit
 *  tests) fall back to the legacy defaults so the rest of the app
 *  doesn't deadlock. */
export async function initSoulBase(): Promise<SoulPorts> {
  if (cached) return cached;
  if (initPromise) return initPromise;
  const api = readWindowElectronAPI();
  installSoulFetchAuth();
  if (!api?.soul?.getPorts) {
    // No Electron bridge, fall through to legacy. Caller is
    // probably running outside the desktop app (a unit test or a
    // dev preview against a hand-started soul on the legacy ports).
    cached = FALLBACK_PORTS;
    return cached;
  }
  initPromise = (async () => {
    try {
      const [ports] = await Promise.all([api.soul.getPorts(), refreshSoulToken()]);
      cached = ports ?? FALLBACK_PORTS;
    } catch {
      cached = FALLBACK_PORTS;
    } finally {
      initPromise = null;
    }
    return cached!;
  })();
  return initPromise;
}

/** Subscribe to live port updates. The supervisor re-emits when soul
 *  respawns, so consumers that want to invalidate their own caches on
 *  a soul restart can hook this. Returns unsubscribe. */
export function subscribeSoulPorts(
  cb: (ports: SoulPorts) => void,
): (() => void) {
  const api = readWindowElectronAPI();
  if (!api?.soul?.onPorts) return () => undefined;
  return api.soul.onPorts((p) => {
    cached = p;
    // New soul process = new token. Refresh before telling consumers, so
    // the URLs they rebuild carry the right one.
    void refreshSoulToken().finally(() => cb(p));
  });
}

/** HTTP base URL for soul (no trailing slash). Safe to call
 *  synchronously AFTER `initSoulBase` has resolved. Before that, it
 *  returns the legacy fallback so calls during the very first render
 *  don't crash, those requests will fail loud against the real soul
 *  if the port differs, which is the correct signal that initSoulBase
 *  needs to run earlier. */
export function getSoulBaseUrl(): string {
  const p = cached ?? FALLBACK_PORTS;
  return `http://127.0.0.1:${p.http}`;
}

/** Player-side signalling WebSocket URL (the renderer connects here
 *  as the WebRTC peer). Same lazy semantics as getSoulBaseUrl. */
export function getSignallingPlayerUrl(): string {
  const p = cached ?? FALLBACK_PORTS;
  return withTokenQuery(`ws://127.0.0.1:${p.signallingPlayer}/`);
}

/** WebSocket URL for one of soul's HTTP-port WS endpoints (e.g.
 *  '/passthrough/ws', '/ws'). Same lazy semantics as getSoulBaseUrl. */
export function getSoulWsUrl(path: string): string {
  const p = cached ?? FALLBACK_PORTS;
  const clean = path.startsWith('/') ? path : `/${path}`;
  return withTokenQuery(`ws://127.0.0.1:${p.http}${clean}`);
}

/** Soul's own portal page in the user's browser. The token rides in the
 *  fragment (never sent to a server, never logged); the page moves it to
 *  sessionStorage and strips it from the address bar. */
export function getSoulPortalUrl(): string {
  const base = `${getSoulBaseUrl()}/`;
  return token ? `${base}#token=${encodeURIComponent(token)}` : base;
}


/** fetch() with a deadline. Every request the user actively waits on goes
 *  through here (2026-09-15): an untimed fetch against a wedged soul or a
 *  stalled edge left spinners running forever. Honours a caller-supplied
 *  signal; otherwise aborts after `ms`. */
export function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  ms = 15_000,
): Promise<Response> {
  const signal = init.signal ?? AbortSignal.timeout(ms);
  return fetch(input, { ...init, signal });
}

// Wrap fetch as soon as this module loads, so no soul request can slip out
// before initSoulBase() runs.
installSoulFetchAuth();
