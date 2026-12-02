// Electron-side hardening: who may talk to the main process, where windows may
// go, what they may ask the OS for, and how links leave the app.
//
// Everything here is policy for the app's OWN webContents. The renderer is
// treated as semi-trusted: it renders LLM output, RSS items and widget specs,
// so any of those could carry an injected link or script. These rules keep a
// compromised page from (a) navigating the privileged window somewhere else,
// (b) opening new in-app windows that inherit mic/camera grants, (c) reaching
// privileged IPC from a frame that is not the app's own page.
//
// Kept in one module so main.ts only wires it up (see the SECURITY blocks
// there) and the rules can be read in one place.

import { app, ipcMain, shell, session, BrowserWindow } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, Session, WebContents } from 'electron';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

/** Ids the main process accepts for anything it turns into a path. */
export const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function isSafeId(v: unknown): v is string {
  return typeof v === 'string' && SAFE_ID.test(v);
}

// ---------------------------------------------------------------------------
// The app's own origin
// ---------------------------------------------------------------------------

/** Dev server origin when running under electron-vite dev, else null. */
function devOrigin(): string | null {
  const u = process.env.ELECTRON_RENDERER_URL;
  if (!u || app.isPackaged) return null;
  try { return new URL(u).origin; } catch { return null; }
}

/** Folder the production renderer is loaded from (dist/renderer). */
function rendererDir(): string {
  return path.resolve(__dirname, '../renderer');
}

/** True when `url` is the app's own renderer page (dev server or the bundled
 *  index.html), never a remote page, a data: URL or another local file. */
export function isAppUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  const dev = devOrigin();
  if (dev && u.origin === dev) return true;
  if (u.protocol === 'file:') {
    try {
      const p = path.resolve(fileURLToPath(u));
      const root = rendererDir();
      return p === root || p.startsWith(root + path.sep);
    } catch {
      return false;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Trusted webContents registry
// ---------------------------------------------------------------------------

type Kind = 'main' | 'overlay' | 'control';
const trusted = new Map<number, Kind>();

/** The screenshot overlay is a data: page; it only needs its own channels. */
const OVERLAY_CHANNELS = new Set([
  'screenshot:overlay-ready',
  'screenshot:complete',
  'screenshot:cancel',
]);

/** The dev control center (dev builds only): soul's address and token, and sending UI descriptors to the
 *  character through the main window. Nothing else (no keys, files, shell or window control). */
const CONTROL_CHANNELS = new Set([
  'soul:get-ports',
  'soul:getToken',
  'control:ue',
]);

export function registerTrustedWindow(win: BrowserWindow, kind: Kind): void {
  const id = win.webContents.id;
  trusted.set(id, kind);
  win.on('closed', () => { trusted.delete(id); });
}

function senderKind(event: IpcMainEvent | IpcMainInvokeEvent): Kind | null {
  const wc = event.sender;
  if (!wc || wc.isDestroyed()) return null;
  return trusted.get(wc.id) ?? null;
}

/** Only the main frame of one of our own windows, showing our own page, may
 *  call privileged IPC. Subframes, other windows and navigated-away pages are
 *  refused. */
export function isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent, channel: string): boolean {
  const kind = senderKind(event);
  if (!kind) return false;
  const frame = event.senderFrame;
  if (!frame) return false;
  // Main frame only: a frame whose parent is set is an iframe.
  if (frame.parent) return false;
  if (kind === 'overlay') {
    return OVERLAY_CHANNELS.has(channel) && frame.url.startsWith('data:text/html');
  }
  if (kind === 'control') {
    return CONTROL_CHANNELS.has(channel) && isAppUrl(frame.url);
  }
  return isAppUrl(frame.url);
}

/** Wraps ipcMain so every handler registered after this call checks its
 *  sender first. Installed once, before any handler is registered, so no
 *  channel can be added without the check (including ones other modules add
 *  later). Listener identity is preserved for removeListener/off. */
let ipcGuardInstalled = false;
export function installIpcSenderGuard(): void {
  if (ipcGuardInstalled) return;
  ipcGuardInstalled = true;
  const m = ipcMain as unknown as Record<string, (...a: unknown[]) => unknown>;
  type Listener = (event: IpcMainEvent, ...args: unknown[]) => unknown;
  type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
  const wrapped = new WeakMap<Listener, Listener>();
  const refuse = (channel: string, event: IpcMainEvent | IpcMainInvokeEvent) => {
    console.warn(`[security] refused IPC "${channel}" from ${event.senderFrame?.url?.slice(0, 120) ?? 'unknown frame'}`);
  };

  const wrapListener = (channel: string, fn: Listener): Listener => {
    let w = wrapped.get(fn);
    if (!w) {
      w = function (this: unknown, event: IpcMainEvent, ...args: unknown[]) {
        if (!isTrustedSender(event, channel)) { refuse(channel, event); return undefined; }
        return fn.call(this, event, ...args);
      };
      wrapped.set(fn, w);
    }
    return w;
  };

  for (const k of ['on', 'addListener']) {
    const orig = m[k].bind(ipcMain);
    m[k] = (channel: unknown, fn: unknown) => orig(channel, wrapListener(String(channel), fn as Listener));
  }
  for (const k of ['off', 'removeListener']) {
    const orig = m[k].bind(ipcMain);
    m[k] = (channel: unknown, fn: unknown) => orig(channel, wrapped.get(fn as Listener) ?? fn);
  }
  for (const k of ['handle', 'handleOnce']) {
    const orig = m[k].bind(ipcMain);
    m[k] = (channel: unknown, fn: unknown) => orig(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (!isTrustedSender(event, String(channel))) {
        refuse(String(channel), event);
        throw new Error('unauthorized sender');
      }
      return (fn as Handler)(event, ...args);
    });
  }
}

// ---------------------------------------------------------------------------
// Links that leave the app
// ---------------------------------------------------------------------------

/** Parses and checks a URL bound for the user's browser. https always; mailto
 *  when asked; plain http only for loopback (soul's own dashboard). No
 *  embedded credentials, bounded length. Returns the normalised href or null. */
export function externalUrl(raw: unknown, opts: { allowLoopbackHttp?: boolean; allowMailto?: boolean } = {}): string | null {
  if (typeof raw !== 'string' || raw.length > 4096) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.username || u.password) return null;
  if (u.protocol === 'https:') return u.href;
  if (u.protocol === 'mailto:' && opts.allowMailto) return u.href;
  if (u.protocol === 'http:' && opts.allowLoopbackHttp
      && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]')) {
    return u.href;
  }
  return null;
}

export async function openExternalSafely(
  raw: unknown, opts: { allowLoopbackHttp?: boolean; allowMailto?: boolean } = {},
): Promise<boolean> {
  const href = externalUrl(raw, opts);
  if (!href) {
    console.warn(`[security] refused to open external URL: ${String(raw).slice(0, 120)}`);
    return false;
  }
  try {
    await shell.openExternal(href);
    return true;
  } catch (err) {
    console.warn('[security] openExternal failed', err);
    return false;
  }
}

/** New windows are never created in-app. https and mailto links go to the
 *  default browser; everything else is dropped. Navigation away from the
 *  app's own page is blocked (an https target opens in the browser instead),
 *  and so are webviews. Applied to every webContents the app creates. */
export function hardenWebContents(wc: WebContents): void {
  wc.setWindowOpenHandler(({ url }) => {
    void openExternalSafely(url, { allowMailto: true });
    return { action: 'deny' };
  });

  const guardNav = (event: { preventDefault: () => void }, url: string) => {
    if (isAppUrl(url)) return;
    // The overlay's own data: page is loaded by loadURL, which does not emit
    // will-navigate; anything else navigating there is refused below.
    event.preventDefault();
    if (/^https:/i.test(url)) void openExternalSafely(url);
    else console.warn(`[security] blocked navigation to ${url.slice(0, 120)}`);
  };
  wc.on('will-navigate', (event, url) => guardNav(event, url));
  wc.on('will-redirect', (event, url) => {
    // Redirects of subresources do not reach here; this is the main frame.
    if (isAppUrl(url)) return;
    event.preventDefault();
    console.warn(`[security] blocked redirect to ${url.slice(0, 120)}`);
  });
  wc.on('will-frame-navigate', (event) => {
    // Subframes: the app has none. A frame that tries to load anything other
    // than our own page is stopped. Main-frame navigations are handled above.
    if (event.isMainFrame) return;
    if (isAppUrl(event.url) || event.url === 'about:blank') return;
    event.preventDefault();
    console.warn(`[security] blocked subframe navigation to ${event.url.slice(0, 120)}`);
  });
  wc.on('will-attach-webview', (event) => { event.preventDefault(); });
}

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

/** What the main window's own page may ask for. Media covers mic (voice) and
 *  camera (video call); geolocation feeds the Weather widget; notifications
 *  back the reminder fallback; sanitized clipboard write backs Copy buttons.
 *  Screen capture is NOT here: the screenshot shortcut uses desktopCapturer in
 *  the main process. */
const MAIN_PERMISSIONS = new Set([
  'media',
  'geolocation',
  'notifications',
  'clipboard-sanitized-write',
]);

function isMainAppContents(wc: WebContents | null | undefined): boolean {
  if (!wc || wc.isDestroyed()) return false;
  return trusted.get(wc.id) === 'main';
}

function originIsApp(origin: string | undefined | null): boolean {
  if (!origin) return false;
  const dev = devOrigin();
  if (dev) return origin === dev;
  // The bundled page is a file:// document, which reports "file://" as its
  // origin. Only the main window gets here, and it cannot navigate to any
  // other file (hardenWebContents), so this is our index.html.
  return origin === 'file://' || origin === 'file:///';
}

export function installPermissionPolicy(ses: Session = session.defaultSession): void {
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    const ok = MAIN_PERMISSIONS.has(permission)
      && isMainAppContents(wc)
      && details.isMainFrame !== false
      && isAppUrl(details.requestingUrl ?? wc.getURL())
      && (permission !== 'media'
        || (details as { mediaTypes?: string[] }).mediaTypes?.every((t) => t === 'audio' || t === 'video') !== false);
    if (!ok) console.warn(`[security] denied permission "${permission}" for ${(details.requestingUrl ?? '').slice(0, 120)}`);
    cb(ok);
  });
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    if (!MAIN_PERMISSIONS.has(permission)) return false;
    if (!isMainAppContents(wc)) return false;
    if (details?.isMainFrame === false) return false;
    return originIsApp(requestingOrigin) || isAppUrl(details?.requestingUrl);
  });
  // WebHID / WebSerial / WebUSB: nothing uses them.
  ses.setDevicePermissionHandler(() => false);
  // getDisplayMedia: never from a page; the screenshot path is main-side.
  ses.setDisplayMediaRequestHandler((_req, cb) => { cb({}); });
}

// ---------------------------------------------------------------------------
// Terminal commands (CLI provider setup)
// ---------------------------------------------------------------------------

/** The only commands the "Open in Terminal" button may run. The renderer sends
 *  an id; the text lives here. Keep in step with CLI_PROVIDER_META in
 *  src/components/CliProviderStatusCard.tsx, which shows the same strings. */
export const TERMINAL_COMMANDS: Readonly<Record<string, string>> = Object.freeze({
  'claude-code:install': 'curl -fsSL https://claude.ai/install.sh | bash',
  'claude-code:setup': 'claude setup-token',
  'gemini-cli:install': 'npm install -g @google/gemini-cli',
  'gemini-cli:setup': 'gemini',
  'codex:install': 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  'codex:setup': 'codex login',
});

/** Opens Terminal (macOS) or cmd (Windows) running one allowlisted command.
 *  No shell is involved on our side: the command reaches AppleScript as an
 *  argv item, never spliced into script text. */
export async function openTerminalWithCommandId(commandId: unknown): Promise<{ ok: boolean; error?: string }> {
  if (typeof commandId !== 'string' || !Object.prototype.hasOwnProperty.call(TERMINAL_COMMANDS, commandId)) {
    return { ok: false, error: 'unknown command' };
  }
  const command = TERMINAL_COMMANDS[commandId];
  const { execFile } = await import('node:child_process');
  return new Promise((resolve) => {
    const done = (err: Error | null) => resolve(err ? { ok: false, error: err.message } : { ok: true });
    if (process.platform === 'darwin') {
      execFile('/usr/bin/osascript', [
        '-e', 'on run argv',
        '-e', 'tell application "Terminal" to do script (item 1 of argv)',
        '-e', 'tell application "Terminal" to activate',
        '-e', 'end run',
        command,
      ], (err) => done(err));
    } else if (process.platform === 'win32') {
      // `start` is a cmd builtin, so cmd.exe is the program; the command is a
      // fixed allowlisted string, passed as its own argument.
      execFile('cmd.exe', ['/c', 'start', 'Unclaw', 'cmd.exe', '/k', command], (err) => done(err));
    } else {
      resolve({ ok: false, error: 'not supported on this platform' });
    }
  });
}

// ---------------------------------------------------------------------------
// Paths the renderer hands over
// ---------------------------------------------------------------------------

/** Character files the user actually chose: picked in a native dialog,
 *  dropped (registered by the preload from a real File), or confirmed in the
 *  deep-link prompt. identity:import-unreal only accepts these. One-shot. */
const approvedImports = new Set<string>();

export function approveImportPath(p: string): void {
  approvedImports.add(path.resolve(p));
  // Bounded: a page cannot grow this without real user drops.
  if (approvedImports.size > 32) {
    const first = approvedImports.values().next().value;
    if (first) approvedImports.delete(first);
  }
}

export function consumeApprovedImport(p: unknown): string | null {
  if (typeof p !== 'string' || !p || p.includes('\0') || !path.isAbsolute(p)) return null;
  const abs = path.resolve(p);
  if (!approvedImports.has(abs)) return null;
  approvedImports.delete(abs);
  return abs;
}

/** A character file or exporter folder the importer can read. */
export function isImportCandidate(p: string): boolean {
  try {
    const st = fs.statSync(p);
    if (st.isDirectory()) return true;
    return st.isFile() && /\.(unclawchar|zip)$/i.test(p);
  } catch {
    return false;
  }
}
