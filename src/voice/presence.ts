// Presence: the small sounds a character makes so talking to her feels like talking to someone. Clips are
// pre-rendered per character (soul/tools/presence_gen.py) and played through the face by soul's /presence/play,
// which returns a job this module sends to the character like a reply (kept out of chat history and transcript).
//
// When she makes them:
//  - listening: in voice mode, at a pause in the middle of your turn (the endpointer is in 'trailing' but still
//    expects more), now and then: a continuer ("mm-hmm", "yeah"), or a reaction when what you just said calls for
//    one ("oh no" for bad news, "oh wow" for good, a laugh for something funny, "really?" for a surprise).
//    Never in your first second and a half, never within a few seconds of the last one, never while she speaks.
//  - thinking: while her reply is on its way she mostly looks up and aside in silence (people think quietly); a
//    "hmm..." / "okay, so..." only sometimes: about 40% of voice turns, on typed turns only after a long wait, never
//    on two turns running, never for small talk ("hi", "thanks", "okay").
//  - greeting: "hey!" / "I'm listening." when you turn voice mode on.
// The words of every clip she played are remembered for a short while so the transcriber's copy of them (her voice
// leaking into the mic) can be stripped from your turn (stripPresenceEcho).

import { getSoulBaseUrl } from '../services/soulBase';
import { sendListeningEvent } from '../services/listening';

export type PresenceCategory =
  | 'continuer' | 'positive' | 'sympathy' | 'amused' | 'surprise' | 'thinking' | 'ack' | 'greeting';

export interface PresenceJob {
  id: string;
  mood?: string;
  behavior?: string;
  duration?: number;
  response?: string;
}

const PREF_KEY = 'unclaw.presence';
const MIN_GAP_MS = 4500;          // between listening sounds
const TURN_GRACE_MS = 1500;       // no sounds this early in your turn
const PAUSE_MS = 280;             // a pause this long, with the endpointer still expecting more, is a cue
const CONTINUER_CHANCE = 0.55;
const THINKING_AFTER_MS = 900;
const TYPED_SOUND_AFTER_MS = 3000;     // typed turns: a filler sound only if the wait gets this long
const VOICE_SOUND_CHANCE = 0.4;
const SMALL_TALK = /^(hi|hey|hello|yo|thanks|thank you|thx|ok|okay|k|cool|nice|great|sure|yes|yeah|yep|no|nope|bye|good ?(morning|night|evening|afternoon)|lol|haha+|hmm+|wow)\b/i;

export function presenceEnabled(): boolean {
  try { return localStorage.getItem(PREF_KEY) !== 'off'; } catch { return true; }
}
export function setPresenceEnabled(on: boolean): void {
  try { localStorage.setItem(PREF_KEY, on ? 'on' : 'off'); } catch { /* ignore */ }
}

// What you just said, by the reaction it calls for. Checked on the words since the last cue only.
const REACTIONS: Array<[PresenceCategory, RegExp]> = [
  ['sympathy', /\b(died|passed away|funeral|sick|ill|hospital|hurts?|lost (my|our|the)|broke up|breakup|dumped|fired|laid off|failed|rejected|terrible|awful|horrible|stressed|exhausted|anxious|depressed|sad|crying|cried|miss (him|her|them)|worst)\b/i],
  ['positive', /\b(got the job|promoted|promotion|won|passed|engaged|married|accepted|finally|amazing|awesome|incredible|excited|so happy|best (day|thing)|nailed it|shipped|launched|bought a)\b/i],
  ['amused', /\b(haha+|lol|lmao|funny|hilarious|joke|ridiculous|so dumb|cracked me up)\b/i],
  ['surprise', /\b(guess what|you won't believe|can you believe|out of nowhere|suddenly|turns out|plot twist|crazy|insane|wild)\b/i],
];

type Dispatch = (job: PresenceJob) => void;

interface PresenceDeps {
  characterId: () => string | null;
  isAISpeaking: () => boolean;
  dispatch: Dispatch;
}

let deps: PresenceDeps | null = null;
let turnStart = 0;
let lastSoundAt = 0;
let pauseCued = false;
let nodCued = false;
let lastNodAt = 0;
const NOD_MIN_GAP_MS = 1500;      // between listening nods
let usedThisTurn = new Set<PresenceCategory>();
let cueTextFrom = 0;              // index into the partial transcript where the last cue looked
let thinkingTimer: number | null = null;
let soundTimer: number | null = null;
let lastSpeechAt = -1e9;          // the user was last heard talking (voice mode): tells voice turns from typed ones
let lastTurnSounded = false;
let inFlight = false;
let busyUntil = 0;                // performance.now() when the clip she is saying ends (plus a breath)
let replyEpoch = 0;               // bumps when her reply starts: a thinking clip that comes back after that is dropped
/** UE starts a job's audio about this long after the descriptor goes out. */
const PLAY_LEAD_MS = 150;
/** Pause between a filler and the reply that follows it. */
const BREATH_MS = 100;
const recentClipText: Array<{ text: string; at: number }> = [];

export function configurePresence(d: PresenceDeps): void { deps = d; }

async function play(category: PresenceCategory): Promise<boolean> {
  const id = deps?.characterId();
  if (!deps || !id || inFlight || !presenceEnabled()) return false;
  inFlight = true;
  const epoch = replyEpoch;
  try {
    const res = await fetch(`${getSoulBaseUrl()}/presence/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ character: id, category }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return false;        // no clips for this character: stay quiet
    const job = (await res.json()) as PresenceJob;
    // Her reply got going while this clip was on its way: a late "hmm" would talk over it, so drop it.
    if (category === 'thinking' && epoch !== replyEpoch) return false;
    deps.dispatch(job);
    lastSoundAt = performance.now();
    busyUntil = lastSoundAt + PLAY_LEAD_MS + (job.duration ?? 0) * 1000 + BREATH_MS;
    if (import.meta.env.DEV) console.debug(`[presence] ${category}: ${job.response ?? ''} (${(job.duration ?? 0).toFixed(2)}s)`);
    if (job.response) {
      recentClipText.push({ text: job.response, at: Date.now() });
      while (recentClipText.length > 8) recentClipText.shift();
    }
    return true;
  } catch {
    return false;
  } finally {
    inFlight = false;
  }
}

/** Voice mode endpointer state changes (idle / armed / speech / trailing / ended). */
export function presenceOnState(state: string): void {
  const now = performance.now();
  if (state === 'speech') {
    lastSpeechAt = performance.now();
    if (turnStart === 0) {
      turnStart = now;
      usedThisTurn = new Set();
      cueTextFrom = 0;
    }
    pauseCued = false;
    nodCued = false;
  } else if (state === 'ended' || state === 'idle') {
    turnStart = 0;
    pauseCued = false;
    nodCued = false;
  }
}

/** Silence timer while the endpointer is in 'trailing': elapsed vs required ms. `partial` is the live transcript. */
export function presenceOnPause(elapsedMs: number, requiredMs: number, partial: string): void {
  if (!deps || turnStart === 0) return;
  const now = performance.now();
  // A nod at most pauses (she is following along); sounds, below, are rarer.
  if (!nodCued && elapsedMs >= PAUSE_MS && requiredMs - elapsedMs >= 250 && now - lastNodAt > NOD_MIN_GAP_MS
      && now - turnStart > 800 && !deps.isAISpeaking()) {
    nodCued = true;
    lastNodAt = now;
    sendListeningEvent('pause');
  }
  if (pauseCued) return;
  if (elapsedMs < PAUSE_MS || requiredMs - elapsedMs < 350) return;     // too short, or the turn is about to end
  if (now - turnStart < TURN_GRACE_MS || now - lastSoundAt < MIN_GAP_MS || deps.isAISpeaking()) return;
  pauseCued = true;
  const fresh = partial.slice(cueTextFrom);
  cueTextFrom = partial.length;
  const hit = REACTIONS.find(([cat, re]) => !usedThisTurn.has(cat) && re.test(fresh));
  if (hit) {
    usedThisTurn.add(hit[0]);
    void play(hit[0]);
  } else if (Math.random() < CONTINUER_CHANCE) {
    void play('continuer');
  }
}

/** A turn of yours was just sent (`text` is what you said): while her reply is on its way she looks away to think,
 *  and sometimes says a filler (see the header). */
export function presenceArmThinking(text = ''): void {
  presenceReplyStarted();
  if (!presenceEnabled()) return;
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const small = words <= 5 && SMALL_TALK.test(text.trim());
  const voiceTurn = performance.now() - lastSpeechAt < 4000;
  const soundNow = voiceTurn && !small && !lastTurnSounded && Math.random() < VOICE_SOUND_CHANCE;
  lastTurnSounded = false;
  thinkingTimer = window.setTimeout(() => {
    thinkingTimer = null;
    if (soundNow) {
      lastTurnSounded = true;
      void play('thinking');
    } else {
      void look();
    }
  }, THINKING_AFTER_MS);
  if (!voiceTurn && !small) {
    soundTimer = window.setTimeout(() => {
      soundTimer = null;
      if (!lastTurnSounded && Math.random() < 0.5) {
        lastTurnSounded = true;
        void play('thinking');
      }
    }, TYPED_SOUND_AFTER_MS);
  }
}

/** The silent thinking look (soul /presence/look). Her reply waits for it like for a filler, so it never snaps. */
async function look(): Promise<void> {
  if (!deps || inFlight) return;
  inFlight = true;
  const epoch = replyEpoch;
  try {
    const res = await fetch(`${getSoulBaseUrl()}/presence/look`, { method: 'POST', signal: AbortSignal.timeout(3000) });
    if (!res.ok || epoch !== replyEpoch) return;
    const job = (await res.json()) as PresenceJob;
    deps.dispatch(job);
    busyUntil = performance.now() + PLAY_LEAD_MS + (job.duration ?? 0) * 1000;
    if (import.meta.env.DEV) console.debug(`[presence] thinking look (${(job.duration ?? 0).toFixed(2)}s)`);
  } catch {
    /* garnish only */
  } finally {
    inFlight = false;
  }
}

/** Her reply audio is going out: no thinking sound now (and none that is still on its way). */
export function presenceReplyStarted(): void {
  if (thinkingTimer !== null) window.clearTimeout(thinkingTimer);
  if (soundTimer !== null) window.clearTimeout(soundTimer);
  thinkingTimer = null;
  soundTimer = null;
  replyEpoch += 1;
}

/** The user cut her off: whatever clip she was saying is gone, and no thinking sound from before is still coming. */
export function presenceInterrupted(): void {
  busyUntil = 0;
  presenceReplyStarted();
}

/** Milliseconds until the clip she is saying has finished (0 when none): her reply waits this long so a filler
 *  ("okay, so...") is never cut off or talked over. */
export function presenceBusyMs(): number {
  return Math.max(0, busyUntil - performance.now());
}

/** Voice mode just turned on. */
export function presenceGreet(): void {
  if (deps && !deps.isAISpeaking()) void play('greeting');
}

/** Remove her own clip words (picked up by the mic) from a transcript of your turn. */
export function stripPresenceEcho(text: string): string {
  const cutoff = Date.now() - 20000;
  let out = ` ${text} `;
  for (const c of recentClipText) {
    if (c.at < cutoff) continue;
    const words = c.text.toLowerCase().replace(/[^a-z' ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const re = new RegExp(`[\\s,.!?]+${words.map((w) => w.replace(/'/g, "'?")).join('[\\s,.!?-]+')}[\\s,.!?]+`, 'i');
    out = out.replace(re, ' ');
  }
  return out.replace(/\s+/g, ' ').trim();
}
