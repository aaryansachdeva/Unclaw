#!/usr/bin/env node
// unclaw-speak , the passthrough "speak" shim.
//
// UnClaw runs in passthrough mode: it does no inference of its own. A
// user's coding agent (Claude Code first, any agent later) decides WHAT
// the avatar says and calls this shim to voice it. The shim finds the
// locally-running UnClaw soul server (via its ports.json discovery file)
// and POSTs the text to /passthrough/speak, which pushes it to the
// UnClaw window for TTS + lipsync + expression on the 3D character.
//
// Three modes, one file (zero npm deps , plain Node 18+):
//   node unclaw-speak.mjs "text" [--mood M] [--action A]   # CLI speak
//   node unclaw-speak.mjs --launch                          # open UnClaw in passthrough
//   node unclaw-speak.mjs --status                          # is a passthrough session live?
//   node unclaw-speak.mjs --mcp                             # stdio MCP server (speak/launch tools)
//
// The MCP mode makes `speak` a first-class tool for ANY MCP client
// (Claude Code, Codex, Gemini CLI, ...). The CLI mode is what the
// bundled Claude Code skill calls so it works in the same session with
// no MCP registration / restart.

import { readFileSync, existsSync, statSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';

// Self-contained (this file is copied ALONE to ~/.unclaw/bin) , no relative imports.
const IS_WIN = platform() === 'win32';
const IS_MAC = platform() === 'darwin';

// --- UnClaw install + ports.json discovery --------------------------------
//
// The shim never links against UnClaw , it talks to it over loopback HTTP.
// soul writes {host, http, ...} to <userData>/runtime/data/ports.json on every
// boot; we read the freshest one and POST to it. The port is only valid while
// UnClaw is running (a stale file fails the /health probe , see passthroughStatus).

/** Electron userData dir for the app, per OS (app name "unclaw"). */
function unclawUserDataDir() {
  if (IS_WIN) return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'unclaw');
  if (IS_MAC) return join(homedir(), 'Library', 'Application Support', 'unclaw');
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'unclaw'); // linux
}

function candidatePortsPaths() {
  const out = [];
  if (process.env.SOUL_PORTS_JSON) out.push(process.env.SOUL_PORTS_JSON);
  if (process.env.SOUL_DATA_DIR) out.push(join(process.env.SOUL_DATA_DIR, 'ports.json'));
  out.push(join(unclawUserDataDir(), 'runtime', 'data', 'ports.json')); // packaged, cross-OS
  out.push(join(homedir(), 'Documents', 'Unclaw-Mac', 'soul', 'data', 'ports.json')); // dev
  return out;
}

/** Is the UnClaw app installed on this machine? (Distinct from running.) Used
 *  to tell "download UnClaw" from "just launch it". Checks the app bundle,
 *  falling back to the userData dir (created on first run). */
function unclawInstalled() {
  const bundles = IS_MAC
    ? ['/Applications/Unclaw.app', join(homedir(), 'Applications', 'Unclaw.app')]
    : IS_WIN
      ? [join(process.env.LOCALAPPDATA || '', 'Programs', 'unclaw', 'Unclaw.exe'),
         join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Unclaw', 'Unclaw.exe')]
      : ['/opt/Unclaw', join(homedir(), '.local', 'share', 'unclaw')]; // linux best-effort
  return bundles.some(existsSync) || existsSync(unclawUserDataDir());
}

function resolvePorts() {
  let best = null;
  for (const p of candidatePortsPaths()) {
    try {
      if (!existsSync(p)) continue;
      const mtime = statSync(p).mtimeMs;
      const data = JSON.parse(readFileSync(p, 'utf8'));
      if (typeof data.http === 'number') {
        if (!best || mtime > best.mtime) best = { data, mtime, path: p };
      }
    } catch { /* unreadable / mid-write / not JSON , skip */ }
  }
  if (best) best.data.__path = best.path;
  return best?.data ?? null;
}

// --- soul auth token -------------------------------------------------------
//
// Since 2026-10-26 soul refuses every route except /health without its
// per-launch token (header X-Unclaw-Token). soul writes it next to its
// ports.json (auth_token, 0600) and the app also writes
// <userData>/soul/auth_token. Prefer the one beside the ports.json we chose,
// so the token and the port always come from the same soul boot.
function soulToken() {
  const ports = resolvePorts();
  const candidates = [];
  if (process.env.UNCLAW_SOUL_TOKEN_FILE) candidates.push(process.env.UNCLAW_SOUL_TOKEN_FILE);
  if (ports?.__path) candidates.push(join(dirname(ports.__path), 'auth_token'));
  candidates.push(join(unclawUserDataDir(), 'soul', 'auth_token'));
  for (const p of candidates) {
    try {
      const t = readFileSync(p, 'utf8').trim();
      if (/^[0-9a-fA-F]{32,256}$/.test(t)) return t;
    } catch { /* missing / unreadable */ }
  }
  return null;
}

/** fetch() to soul with the auth header attached. */
function soulFetch(url, init = {}) {
  const tok = soulToken();
  const headers = { ...(init.headers || {}) };
  if (tok) headers['X-Unclaw-Token'] = tok;
  return fetch(url, { ...init, headers });
}

function soulHttpBase() {
  const ports = resolvePorts();
  if (!ports) return null;
  const host = ports.host || '127.0.0.1';
  return `http://${host}:${ports.http}`;
}

// --- connected-agent identity ---------------------------------------------
//
// The MCP client identifies itself in the `initialize` handshake
// (clientInfo.name , "claude-code", "codex", "opencode", "openclaw", ...). We
// surface that to the UnClaw UI ("Connected to Claude Code") via a best-effort
// POST on connect + on every speak. process.cwd() is the agent's working dir
// (usually its project), a lightweight session hint since MCP carries no
// session id.

let AGENT_NAME = null;    // friendly label, e.g. "Claude Code"
let AGENT_PROJECT = null; // basename of the agent's cwd, e.g. "UnClaw"

const AGENT_LABELS = {
  'claude-code': 'Claude Code', claude: 'Claude Code',
  codex: 'Codex', 'codex-cli': 'Codex',
  opencode: 'opencode',
  openclaw: 'OpenClaw',
  gemini: 'Gemini CLI', 'gemini-cli': 'Gemini CLI',
  cursor: 'Cursor', cline: 'Cline',
  roo: 'Roo Code', 'roo-code': 'Roo Code',
  windsurf: 'Windsurf',
};

function friendlyAgent(name) {
  if (!name || typeof name !== 'string') return null;
  return AGENT_LABELS[name.trim().toLowerCase()] || name.trim().slice(0, 40);
}

/** basename of the agent's cwd, if it's informative (not home/root/our dir). */
function projectName() {
  try {
    const cwd = process.cwd();
    if (!cwd || cwd === homedir()) return null;
    const base = cwd.split(/[/\\]/).filter(Boolean).pop() || '';
    return base && base !== '.unclaw' ? base.slice(0, 40) : null;
  } catch { return null; }
}

/** Tell soul who's driving, before the first speak (best-effort , no-op if
 *  UnClaw isn't up yet, in which case the first speak carries it instead). */
async function postAgent() {
  const base = soulHttpBase();
  if (!base || !AGENT_NAME) return;
  try {
    await soulFetch(`${base}/passthrough/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent: AGENT_NAME, project: AGENT_PROJECT }),
      signal: AbortSignal.timeout(4_000),
    });
  } catch { /* best-effort */ }
}

// --- HTTP calls -----------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One POST to /passthrough/speak. Returns soul's body, or an {ok:false,error}. */
async function speakOnce({ text, mood, action }) {
  const base = soulHttpBase();
  if (!base) return { ok: false, delivered: 0, error: 'UnClaw soul server not found (no ports.json).' };
  let res;
  try {
    res = await soulFetch(`${base}/passthrough/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, mood: mood || null, action: action || null, agent: AGENT_NAME, project: AGENT_PROJECT }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    return { ok: false, delivered: 0, error: `could not reach UnClaw soul at ${base}: ${e.message}` };
  }
  let body = {};
  try { body = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) return { ok: false, delivered: 0, error: `soul /passthrough/speak ${res.status}`, ...body };
  return body; // { ok, delivered, muted?, verbosity? }
}

/** Poll until the passthrough session is READY (connected + signed-in +
 *  onboarded), or timeout. Readiness , not mere connection , is what lets
 *  /speak actually render. */
async function waitForReady(capMs) {
  const deadline = Date.now() + capMs;
  while (Date.now() < deadline) {
    const s = await passthroughStatus();
    if (s.ready) return true;
    await sleep(1500);
  }
  return false;
}

// Speak with LAZY auto-launch: try to deliver first (zero overhead when UnClaw
// is already up); only if nothing received it AND UnClaw is installed do we
// launch passthrough, wait for it to be READY, and retry ONCE. Disable with
// UNCLAW_NO_AUTOLAUNCH=1.
//   * muted        → held (agent should stop speaking until unmuted).
//   * notReady     → a session is open but the user isn't signed in / set up,
//                    so nothing would render , tell the user, don't launch.
async function postSpeak({ text, mood, action }) {
  const first = await speakOnce({ text, mood, action });
  if (first.muted) return first;
  if (first.delivered > 0 && first.ready === false) return { ...first, notReady: true };
  if (first.delivered > 0) return first; // delivered + renderable
  if (process.env.UNCLAW_NO_AUTOLAUNCH || !unclawInstalled()) return first;

  // Nothing received it. Launch UnClaw (warm = flip to passthrough, fast; cold
  // = full app + UE boot, slow) and wait until it's actually ready to render.
  const wasRunning = !!soulHttpBase();
  await launchPassthrough();
  const ready = await waitForReady(wasRunning ? 25_000 : 90_000);
  if (!ready) {
    const s = await passthroughStatus();
    return { ...first, autolaunch: s.connected ? 'launched, but not signed in / set up yet' : 'timed out waiting for UnClaw to come up' };
  }
  return { ...(await speakOnce({ text, mood, action })), autolaunched: true };
}

async function passthroughStatus() {
  const installed = unclawInstalled();
  const base = soulHttpBase();
  if (!base) return { installed, running: false, connected: false, reason: installed ? 'installed but not running' : 'UnClaw not installed' };
  // /health reports whether soul is up + how many passthrough renderers are
  // subscribed; /passthrough/prefs reports the user's talkativeness + mute.
  try {
    const res = await soulFetch(`${base}/health`, { signal: AbortSignal.timeout(4_000) });
    const ok = res.ok;
    let j = {};
    try { j = await res.json(); } catch { /* ignore */ }
    let prefs = {};
    try {
      const pr = await soulFetch(`${base}/passthrough/prefs`, { signal: AbortSignal.timeout(4_000) });
      if (pr.ok) prefs = await pr.json();
    } catch { /* prefs optional */ }
    return {
      installed,
      running: ok,
      connected: (j.passthrough_clients ?? 0) > 0,
      ready: !!j.passthrough_ready, // connected AND signed-in + onboarded
      verbosity: prefs.verbosity ?? 'balanced',
      muted: !!prefs.muted,
      base,
    };
  } catch (e) {
    return { installed, running: false, connected: false, ready: false, reason: e.message };
  }
}

// --- launch ---------------------------------------------------------------

async function launchPassthrough() {
  // Already live? Then there is nothing to launch, and re-opening the deep
  // link would only churn window activation. This matters because agents
  // call launch_unclaw defensively (the skill lists it as step 1) and the
  // speak path retries it whenever a line lands during a socket reconnect.
  const s = await passthroughStatus();
  if (s.connected) return { ok: true, alreadyRunning: true };

  // macOS: `open` the deep link, which cold-starts UnClaw (or wakes it) into
  // passthrough via its unclaw://passthrough handler.
  //
  // `-g` (do not bring the application to the foreground) is load-bearing.
  // Without it LaunchServices ACTIVATES UnClaw, ripping key-window status
  // away from the terminal the user is working in , mid-keystroke, every
  // time the agent speaks. UnClaw's window is always-on-top, so it is
  // already visible; it does not need to be frontmost to be seen.
  return new Promise((resolve) => {
    const child = spawn('open', ['-g', 'unclaw://passthrough'], { stdio: 'ignore', detached: true });
    child.on('error', (e) => resolve({ ok: false, error: e.message }));
    child.on('spawn', () => { child.unref(); resolve({ ok: true }); });
  });
}

// --- MCP stdio server -----------------------------------------------------
//
// Minimal hand-rolled MCP (JSON-RPC 2.0 over stdio, line-delimited via
// Content-Length framing). Implements initialize, tools/list, tools/call
// for `speak` and `launch_unclaw`. Enough for Claude Code / Codex / any
// MCP client to expose speak as a native tool. No SDK dependency.

function mcpServer() {
  const TOOLS = [
    {
      name: 'speak',
      description:
        "Voice a line aloud through the user's UnClaw avatar (TTS + lipsync + "
        + 'facial expression on the 3D character). Use this ONLY for words meant '
        + 'to be spoken to the user, not for your regular text output. Keep it '
        + 'conversational and concise , it is heard, not read.',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The line to speak aloud.' },
          mood: {
            type: 'string',
            description: "Optional expression hint, e.g. 'joyful', 'tender', "
              + "'excited', 'neutral', 'thoughtful'.",
          },
          action: {
            type: 'string',
            description: "Optional one-shot gesture, e.g. 'celebrate', "
              + "'give_a_kiss', 'do_dance', 'say_hello'.",
          },
        },
        required: ['text'],
      },
    },
    {
      name: 'launch_unclaw',
      description:
        'Launch (or focus) the UnClaw avatar window in passthrough mode so '
        + 'subsequent speak calls are heard. Safe to call again if already open.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'unclaw_status',
      description:
        'Check whether a live UnClaw passthrough session is connected and the '
        + "user's current talkativeness + mute settings, BEFORE speaking. Use "
        + 'this if you want to know if speech will be heard, or to tune how much '
        + 'you say to the talkativeness level.',
      inputSchema: { type: 'object', properties: {} },
    },
  ];

  // MCP stdio transport = newline-delimited JSON: one JSON-RPC message per
  // line, no embedded newlines. (NOT LSP `Content-Length` framing , that reads
  // as silence to every MCP client: Claude Code, Codex, Gemini CLI, Cursor, ...)
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, '').trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      void handle(msg);
    }
  });

  function send(obj) {
    process.stdout.write(JSON.stringify(obj) + '\n');
  }

  async function handle(msg) {
    const { id, method, params } = msg;
    if (method === 'initialize') {
      // Remember who connected (surfaced in the UnClaw UI). clientInfo.name is
      // the agent id per the MCP handshake.
      AGENT_NAME = friendlyAgent(params?.clientInfo?.name) || AGENT_NAME;
      AGENT_PROJECT = projectName();
      void postAgent(); // announce now if UnClaw is already up
      send({
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'unclaw', version: '1.0.0' },
        },
      });
      return;
    }
    if (method === 'notifications/initialized') return; // no-op
    if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }
    if (method === 'tools/call') {
      const name = params?.name;
      const args = params?.arguments || {};
      let text;
      if (name === 'speak') {
        const r = await postSpeak({ text: args.text || '', mood: args.mood, action: args.action });
        const pref = r.verbosity ? ` [talkativeness: ${r.verbosity}]` : '';
        if (r.muted) {
          text = `Held , the user has the avatar MUTED. Stop calling speak until it clears.${pref}`;
        } else if (r.notReady) {
          text = 'UnClaw is open but the user is not signed in / finished setup yet, so nothing will play. Ask them to sign in and finish setup in UnClaw, then try again.';
        } else if (r.ok && r.delivered > 0) {
          text = `Spoken${r.autolaunched ? ' (auto-launched UnClaw first)' : ''} (delivered to ${r.delivered} window${r.delivered === 1 ? '' : 's'}).${pref}`;
        } else if (r.autolaunch) {
          text = `Launched UnClaw , ${r.autolaunch}. Try speaking again in a moment.`;
        } else {
          text = `Not spoken: ${r.error || 'unknown error'}${pref}`;
        }
      } else if (name === 'launch_unclaw') {
        const r = await launchPassthrough();
        text = !r.ok ? `Launch failed: ${r.error}`
          : r.alreadyRunning ? 'UnClaw is already live in passthrough mode , go ahead and speak.'
          : 'UnClaw launching in passthrough mode.';
      } else if (name === 'unclaw_status') {
        const s = await passthroughStatus();
        text = !s.running ? 'UnClaw is not running , launch it first (launch_unclaw).'
          : !s.connected ? 'UnClaw is running but no passthrough session is connected yet , speech will not be heard.'
          : `Live. talkativeness: ${s.verbosity}${s.muted ? ' , MUTED (hold speech until unmuted)' : ''}.`;
      } else {
        send({ jsonrpc: '2.0', id, error: { code: -32601, message: `unknown tool ${name}` } });
        return;
      }
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
      return;
    }
    if (id != null) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `unknown method ${method}` } });
    }
  }
}

// --- CLI entry ------------------------------------------------------------

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--mood') out.mood = argv[++i];
    else if (a === '--action') out.action = argv[++i];
    else if (a.startsWith('--')) out[a.slice(2)] = true;
    else out._.push(a);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.mcp) { mcpServer(); return; } // long-lived

  if (args.launch) {
    const r = await launchPassthrough();
    console.log(!r.ok ? `Launch failed: ${r.error}`
      : r.alreadyRunning ? 'UnClaw already live in passthrough mode.'
      : 'UnClaw launching in passthrough mode.');
    process.exit(r.ok ? 0 : 1);
  }

  if (args.status) {
    const s = await passthroughStatus();
    console.log(JSON.stringify(s, null, 2));
    process.exit(s.running ? 0 : 1);
  }

  const text = args._.join(' ').trim();
  if (!text) {
    console.error('usage: unclaw-speak "text to say" [--mood M] [--action A]');
    console.error('       unclaw-speak --launch | --status | --mcp');
    process.exit(2);
  }
  const r = await postSpeak({ text, mood: args.mood, action: args.action });
  const pref = r.verbosity ? `  [talkativeness: ${r.verbosity}]` : '';
  if (r.muted) {
    console.log(`held , avatar is MUTED (hold speech until unmuted)${pref}`);
    process.exit(0);
  } else if (r.ok) {
    console.log(`spoken (delivered to ${r.delivered} window${r.delivered === 1 ? '' : 's'})${pref}`);
    process.exit(0);
  } else {
    console.error(`not spoken: ${r.error || 'unknown error'}${pref}`);
    process.exit(1);
  }
}

// Reusable core for the `unclaw` CLI (doctor/test/status) , importing this
// file must NOT run the CLI.
export { soulHttpBase, resolvePorts, postSpeak, passthroughStatus, launchPassthrough, unclawInstalled };

// Run the CLI only when invoked directly (`node unclaw-speak.mjs ...`), not
// when imported by bin/unclaw.mjs.
import { argv } from 'node:process';
import { fileURLToPath as _f2u } from 'node:url';
if (argv[1] && (() => { try { return _f2u(import.meta.url) === argv[1]; } catch { return false; } })()) {
  main();
}
