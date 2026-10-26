// Token plumbing between the Electron main process and soul (security audit
// 2026-10-26, items C1/C2/H2/H3). Soul now refuses every route except /health
// without a token; this module owns where that token comes from and who gets
// it.
//
//   * newSoulSession(): a fresh 32-byte hex token per soul launch, passed to
//     soul as SOUL_AUTH_TOKEN and written to <userData>/soul/auth_token (0600,
//     dir 0700) for local clients that are not the renderer (the unclaw-speak
//     MCP shim, CLIs). Also a second, narrower token for the Chrome extension
//     (SOUL_EXT_TOKEN) that soul only honours on the side panel's routes.
//   * The renderer asks for the main token over IPC ('soul:getToken').
//   * Electron main's own fetches to soul get the header through a fetch
//     wrapper (installMainFetchAuth) so callers stay unchanged.
//   * The Chrome extension gets its token and soul's ports from a native
//     messaging host (installNativeHost + writeExtensionHandoff). That
//     replaces the old fixed discovery port 8973, which answered any web
//     page and could be squatted.
//   * BYOK keys go to soul over fd 3 at spawn (keysPayloadForSpawn) and over
//     POST /byok/keys after a change (pushKeysToSoul); no plaintext file.

import { app, safeStorage } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const STORE_EXTENSION_ID = 'kkocfakiallpdjnaenloanfcneagodfl';
const NATIVE_HOST_NAME = 'io.unclaw.bridge';

let mainToken = '';
let extToken = '';
let soulHttpPort: (() => number | null) | null = null;

function soulDir(): string {
  return path.join(app.getPath('userData'), 'soul');
}

export function authTokenPath(): string {
  return path.join(soulDir(), 'auth_token');
}

function extensionHandoffPath(): string {
  return path.join(soulDir(), 'extension.json');
}

/** Write a file owner-only, atomically (tmp + rename), in a 0700 dir. */
function writePrivate(file: string, data: string, mode = 0o600): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try { fs.chmodSync(path.dirname(file), 0o700); } catch { /* best effort */ }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, { mode });
  fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, file);
}

/** Mint the tokens for one soul launch and publish the main token file.
 *  Returns the env vars to add to soul's spawn environment. */
export function newSoulSession(): Record<string, string> {
  mainToken = crypto.randomBytes(32).toString('hex');
  extToken = crypto.randomBytes(32).toString('hex');
  try {
    writePrivate(authTokenPath(), mainToken);
  } catch (err) {
    console.warn('[soulAuth] could not write auth_token', err);
  }
  const env: Record<string, string> = {
    SOUL_AUTH_TOKEN: mainToken,
    SOUL_EXT_TOKEN: extToken,
  };
  const devIds = process.env.UNCLAW_EXTENSION_IDS;
  if (devIds) env.UNCLAW_EXTENSION_IDS = devIds;
  return env;
}

/** Dev attach to a soul someone started by hand: it minted its own token and
 *  wrote it next to its ports.json. The extension is not paired in this mode. */
export function adoptExternalSoulToken(soulDataDir: string): boolean {
  try {
    const tok = fs.readFileSync(path.join(soulDataDir, 'auth_token'), 'utf8').trim();
    if (!/^[0-9a-f]{32,256}$/i.test(tok)) return false;
    mainToken = tok;
    extToken = '';
    writePrivate(authTokenPath(), mainToken);
    return true;
  } catch {
    return false;
  }
}

export function getSoulToken(): string {
  return mainToken;
}

/** Headers for a main-process request to soul. */
export function soulAuthHeaders(): Record<string, string> {
  return mainToken ? { 'X-Unclaw-Token': mainToken } : {};
}

function isSoulUrl(raw: string): boolean {
  const port = soulHttpPort?.();
  if (!port) return false;
  try {
    const u = new URL(raw);
    return (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
      && Number(u.port) === port && u.protocol === 'http:';
  } catch {
    return false;
  }
}

/** Wrap the main process's global fetch so every request to soul's HTTP
 *  port carries the token (streamLease's polls, the Play here disconnect).
 *  Idempotent. Other hosts pass through untouched. */
export function installMainFetchAuth(getPort: () => number | null): void {
  soulHttpPort = getPort;
  const g = globalThis as typeof globalThis & { __unclawSoulFetch?: boolean };
  if (g.__unclawSoulFetch) return;
  g.__unclawSoulFetch = true;
  const orig = globalThis.fetch.bind(globalThis);
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input
      : input instanceof URL ? input.toString() : input.url;
    if (!mainToken || !isSoulUrl(url)) return orig(input, init);
    const headers = new Headers(init?.headers
      ?? (typeof input === 'object' && !(input instanceof URL) ? input.headers : undefined));
    headers.set('X-Unclaw-Token', mainToken);
    return orig(input, { ...init, headers });
  }) as typeof fetch;
}

// ---------------------------------------------------------------------------
// BYOK keys
// ---------------------------------------------------------------------------

/** Decrypted apiKeys.bin as a JSON string, or null when there are none or it
 *  cannot be read. */
export function readDecryptedKeys(): string | null {
  const bin = path.join(app.getPath('userData'), 'apiKeys.bin');
  try {
    if (!fs.existsSync(bin)) return null;
    const raw = fs.readFileSync(bin);
    const text = safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(raw)
      : raw.toString('utf-8');
    JSON.parse(text); // validate
    return text;
  } catch (err) {
    console.warn('[soulAuth] could not read apiKeys.bin', err);
    return null;
  }
}

/** The one JSON value written to soul's fd 3 at spawn ("null" = no keys). */
export function keysPayloadForSpawn(): string {
  return readDecryptedKeys() ?? 'null';
}

/** Push the current keys to a running soul. Returns false when soul is not
 *  reachable (the next spawn passes them over fd 3 anyway). */
export async function pushKeysToSoul(): Promise<boolean> {
  const port = soulHttpPort?.();
  if (!port || !mainToken) return false;
  const text = readDecryptedKeys();
  let keys: unknown = null;
  try { keys = text ? JSON.parse(text) : null; } catch { keys = null; }
  try {
    const res = await fetch(`http://127.0.0.1:${port}/byok/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...soulAuthHeaders() },
      body: JSON.stringify({ keys }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Delete the pre-2026-10-26 plaintext keys bridge if an older build left it. */
export function removeLegacyKeysFile(): void {
  try {
    const legacy = path.join(app.getPath('userData'), 'apiKeys.plain.json');
    if (fs.existsSync(legacy)) fs.unlinkSync(legacy);
  } catch { /* best effort */ }
}

// ---------------------------------------------------------------------------
// Chrome extension: native messaging host
// ---------------------------------------------------------------------------

/** What the native host hands the extension: its scoped token + soul's ports.
 *  Rewritten whenever soul's ports are (re)announced. */
export function writeExtensionHandoff(ports: { http: number; signallingPlayer: number }): void {
  if (!extToken) return;
  try {
    writePrivate(extensionHandoffPath(), JSON.stringify({
      app: 'unclaw', v: 1, token: extToken,
      http: ports.http, signalling_player: ports.signallingPlayer,
    }));
  } catch (err) {
    console.warn('[soulAuth] could not write extension handoff', err);
  }
}

export function clearExtensionHandoff(): void {
  try { fs.unlinkSync(extensionHandoffPath()); } catch { /* absent */ }
}

function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Per-user NativeMessagingHosts dirs of Chromium browsers on macOS. Only
 *  browsers that are installed (their profile root exists) get a manifest. */
function nativeHostDirs(): string[] {
  const base = path.join(app.getPath('home'), 'Library', 'Application Support');
  const roots = [
    'Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Dev', 'Google/Chrome Canary',
    'Chromium', 'BraveSoftware/Brave-Browser', 'Microsoft Edge', 'Vivaldi',
    'Arc/User Data',
  ];
  return roots
    .map((r) => path.join(base, r))
    .filter((r) => { try { return fs.statSync(r).isDirectory(); } catch { return false; } })
    .map((r) => path.join(r, 'NativeMessagingHosts'));
}

/** Install (or refresh) the native messaging host the Chrome extension asks
 *  for its token. The host is a tiny /bin/sh script: it reads and discards
 *  Chrome's request, then answers with the 0600 handoff file framed the way
 *  native messaging wants (4-byte little-endian length + JSON). Chrome only
 *  launches it for the origins listed in the manifest. macOS only. */
export function installNativeHost(): void {
  if (process.platform !== 'darwin') return;
  try {
    const script = path.join(soulDir(), 'native-host.sh');
    const body = [
      '#!/bin/sh',
      '# Unclaw native messaging host (written by the Unclaw app).',
      '# Answers the Unclaw Chrome extension with its scoped soul token and ports.',
      `F=${shQuote(extensionHandoffPath())}`,
      'len=$(dd bs=4 count=1 2>/dev/null | od -An -tu4 | tr -d " \\n")',
      'case "$len" in ""|*[!0-9]*) len=0 ;; esac',
      'if [ "$len" -gt 0 ] && [ "$len" -lt 65536 ]; then dd bs="$len" count=1 >/dev/null 2>&1; fi',
      'if [ -r "$F" ]; then msg=$(cat "$F"); else msg=\'{"app":"unclaw","error":"not_running"}\'; fi',
      'n=$(printf "%s" "$msg" | wc -c | tr -d " ")',
      'printf "$(printf \'\\\\%03o\\\\%03o\\\\%03o\\\\%03o\' $((n & 255)) $(((n >> 8) & 255)) $(((n >> 16) & 255)) $(((n >> 24) & 255)))"',
      'printf "%s" "$msg"',
      '',
    ].join('\n');
    writePrivate(script, body, 0o700);
    const origins = [STORE_EXTENSION_ID,
      ...(process.env.UNCLAW_EXTENSION_IDS ?? '').split(',').map((s) => s.trim())
        .filter((s) => /^[a-p]{32}$/.test(s))]
      .map((id) => `chrome-extension://${id}/`);
    const manifest = JSON.stringify({
      name: NATIVE_HOST_NAME,
      description: 'Unclaw local bridge',
      path: script,
      type: 'stdio',
      allowed_origins: origins,
    }, null, 2);
    for (const dir of nativeHostDirs()) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${NATIVE_HOST_NAME}.json`), manifest, { mode: 0o644 });
      } catch (err) {
        console.warn('[soulAuth] native host manifest write failed for', dir, err);
      }
    }
  } catch (err) {
    console.warn('[soulAuth] native host install failed', err);
  }
}
