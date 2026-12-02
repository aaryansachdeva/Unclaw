// Spoken transcript: which words of the reply being spoken have been said so far, in time with her voice.
// SpokenTranscript draws the chat history and uses this to reveal the newest reply word by word.
//
// Fed from the two places every spoken reply passes through in App.tsx: dispatchChatResult (one audio clip for the
// whole reply: chat, passthrough, escalation answers, the control center's talk test) and dispatchChatChunk (streamed
// replies, one audio chunk per sentence or so, each dispatched as it starts playing). Soul sends no word timings, so
// each word's start is estimated inside its audio segment by length, with extra weight for the pauses punctuation
// makes. A streamed chunk is matched to the sentence(s) whose estimated length best fits its duration, and the
// speaking rate is re-estimated from every chunk, so the reveal stays locked to the voice sentence by sentence.

export interface TranscriptSnapshot {
  /** Changes with each new reply. */
  key: number;
  /** The reply being spoken (trimmed), matched against the chat history's last assistant turn. */
  text: string;
  words: string[];
  /** How many words have been spoken so far. */
  revealed: number;
}

/** The voice starts a moment after the descriptor goes out (UE fetches the job, then plays). */
const LEAD_MS = 160;
/** Chars per second of typical TTS speech, the starting guess before any chunk measures it. */
const DEFAULT_RATE = 14;
const TICK_MS = 40;

let snap: TranscriptSnapshot = { key: 0, text: '', words: [], revealed: 0 };
const listeners = new Set<() => void>();

let text = '';
let sentences: Array<{ first: number; end: number; chars: number }> = [];
let revealAt: number[] = [];      // per word, performance.now() ms; Infinity until scheduled
let nextSentence = 0;             // first sentence not yet given audio time
let timelineEnd = 0;              // when the last scheduled segment ends
let rate = DEFAULT_RATE;
let finished = false;
let timer: number | null = null;

function emit(next: Partial<TranscriptSnapshot>) {
  snap = { ...snap, ...next };
  listeners.forEach((l) => l());
}

function weight(w: string): number {
  let x = w.length + 1;
  if (/[,;:]$/.test(w)) x += 3;
  else if (/[.!?…]["')\]]*$/.test(w)) x += 5;
  return x;
}

function start(reply: string) {
  stopTimer();
  text = reply;
  const words: string[] = [];
  sentences = [];
  for (const s of reply.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…]["')\]]*)\s+/)) {
    const ws = s.split(' ').filter(Boolean);
    if (!ws.length) continue;
    sentences.push({ first: words.length, end: words.length + ws.length, chars: s.length });
    words.push(...ws);
  }
  revealAt = words.map(() => Infinity);
  nextSentence = 0;
  timelineEnd = performance.now() + LEAD_MS;
  rate = DEFAULT_RATE;
  finished = false;
  emit({ key: snap.key + 1, text: reply, words, revealed: 0 });
  startTimer();
}

/** Spread words [a, b) over an audio segment starting at t0 (ms) lasting durMs. */
function place(a: number, b: number, t0: number, durMs: number) {
  const ws = snap.words.slice(a, b);
  const total = ws.reduce((s, w) => s + weight(w), 0) || 1;
  let acc = 0;
  ws.forEach((w, i) => {
    revealAt[a + i] = t0 + durMs * 0.94 * (acc / total);
    acc += weight(w);
  });
  timelineEnd = Math.max(timelineEnd, t0 + durMs);
}

/** A reply spoken as one clip (duration in seconds; estimated from length when soul gave none). */
export function speakReply(reply: string, durationSec?: number) {
  const clean = reply?.trim();
  if (!clean) return;
  start(clean);
  const dur = durationSec && durationSec > 0 ? durationSec * 1000 : (clean.length / DEFAULT_RATE) * 1000;
  place(0, snap.words.length, performance.now() + LEAD_MS, dur);
  nextSentence = sentences.length;
  finished = true;
}

/** One streamed chunk starting to play now. `reply` is the whole reply (soul sends it on every chunk). */
export function speakChunk(reply: string, durationSec: number | undefined) {
  const clean = reply?.trim();
  if (!clean) return;
  if (clean !== text || finished) start(clean);
  if (!(durationSec && durationSec > 0) || nextSentence >= sentences.length) return;
  const durMs = durationSec * 1000;
  // Take the sentence(s) whose estimated spoken length best matches this chunk.
  const est = (chars: number) => (chars / rate) * 1000;
  let j = nextSentence;
  let chars = sentences[j].chars;
  while (j + 1 < sentences.length
    && Math.abs(durMs - est(chars + sentences[j + 1].chars)) < Math.abs(durMs - est(chars))) {
    j += 1;
    chars += sentences[j].chars;
  }
  rate = 0.5 * rate + 0.5 * (chars / durationSec);
  const t0 = Math.max(performance.now() + LEAD_MS, timelineEnd);
  if (import.meta.env.DEV) {
    console.debug(`[transcript] chunk ${durationSec.toFixed(2)}s -> sentences ${nextSentence}..${j} (${chars} chars, ${(chars / durationSec).toFixed(1)} c/s): ${snap.words.slice(sentences[nextSentence].first, sentences[j].end).join(' ').slice(0, 80)}`);
  }
  place(sentences[nextSentence].first, sentences[j].end, t0, durMs);
  nextSentence = j + 1;
}

/** The streamed reply is complete: any words no chunk claimed follow the last one at the measured rate. */
export function finishStream() {
  if (finished || !snap.words.length) return;
  finished = true;
  if (nextSentence < sentences.length) {
    const first = sentences[nextSentence].first;
    const chars = sentences.slice(nextSentence).reduce((s, x) => s + x.chars, 0);
    place(first, snap.words.length, Math.max(timelineEnd, performance.now() + LEAD_MS), (chars / rate) * 1000);
    nextSentence = sentences.length;
  }
}

/** Stop revealing (new user turn, interruption, cancelled reply): the reply shows in full, as in the chat pane. */
export function clearTranscript() {
  stopTimer();
  text = '';
  finished = true;
  if (snap.revealed < snap.words.length) emit({ revealed: snap.words.length });
}

function startTimer() {
  timer = window.setInterval(() => {
    const now = performance.now();
    let n = snap.revealed;
    while (n < revealAt.length && revealAt[n] <= now) n += 1;
    if (n !== snap.revealed) emit({ revealed: n });
    if (finished && n >= revealAt.length) stopTimer();
  }, TICK_MS);
}

function stopTimer() {
  if (timer !== null) window.clearInterval(timer);
  timer = null;
}

export function subscribeTranscript(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function getTranscript(): TranscriptSnapshot {
  return snap;
}
