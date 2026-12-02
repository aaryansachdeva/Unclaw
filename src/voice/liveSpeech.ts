// Live speech-to-speech mode (dev, experimental). When it is on, the continuous voice button talks to a full-duplex
// speech model running in soul (soul/soul/sophon_live.py) instead of the transcribe -> chat -> TTS path: the model
// hears the user, backchannels and replies in the character's voice, and soul plays its speech through the character
// with lipsync. Push-to-talk and typing are unchanged.
//
// The model is warmed (loaded) as soon as the setting is on, so the first conversation starts at once, and unloaded
// when it is turned off (it holds several GB). Preferences are device-local (localStorage), shared by Settings and App
// through one module-level store.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getSoulBaseUrl, soulAuthHeaders } from '../services/soulBase';

export type LiveEngine = 'haru' | 'sophon';
export type Backchannel = 'low' | 'mid' | 'high';

export interface LivePrefs {
  enabled: boolean;
  engine: LiveEngine;
  /** With headphones the microphone stays open while she speaks, so the user can interrupt (and she can hear
   *  "mm-hmm"). Without them it is muted while she talks, or her own voice from the speakers would be heard. */
  headphones: boolean;
  backchannel: Backchannel;
  /** Microphone name as soul lists it; '' = automatic (the built-in mic when the default is a Bluetooth headset, whose
   *  call-quality microphone the model understands poorly and which drops the headset's sound to call quality). */
  mic: string;
}

export const LIVE_ENGINES: { id: LiveEngine; label: string; note: string }[] = [
  { id: 'haru', label: 'Haru 4B (character voice, backchannels)', note: 'about 7 GB of memory while on' },
  { id: 'sophon', label: 'Sophon Realtime 4B (built-in voices)', note: 'about 9 GB of memory while on' },
];

/** Shown in dev builds, or anywhere with localStorage unclaw.liveSpeech.show = 1. */
export const LIVE_SPEECH_AVAILABLE = (() => {
  try { return import.meta.env.DEV || localStorage.getItem('unclaw.liveSpeech.show') === '1'; } catch { return false; }
})();

const KEY = 'unclaw.liveSpeech.v1';
const DEFAULTS: LivePrefs = { enabled: false, engine: 'haru', headphones: true, backchannel: 'mid', mic: '' };

function load(): LivePrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null') as Partial<LivePrefs> | null;
    if (v && typeof v === 'object') {
      return {
        enabled: v.enabled === true,
        engine: v.engine === 'sophon' ? 'sophon' : 'haru',
        headphones: v.headphones !== false,
        backchannel: v.backchannel === 'low' || v.backchannel === 'high' ? v.backchannel : 'mid',
        mic: typeof v.mic === 'string' ? v.mic : '',
      };
    }
  } catch { /* unavailable or corrupt: defaults */ }
  return { ...DEFAULTS };
}

let prefs = load();
const listeners = new Set<() => void>();
export function getLivePrefs(): LivePrefs { return prefs; }
export function setLivePrefs(patch: Partial<LivePrefs>): void {
  prefs = { ...prefs, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* not persisted */ }
  for (const l of listeners) l();
}
export function useLivePrefs(): LivePrefs {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, getLivePrefs);
}

// --- soul ----------------------------------------------------------------------------------------------------------

export interface LiveStatus {
  state: 'off' | 'starting' | 'listening' | 'error';
  error: string;
  engine?: LiveEngine;
  speaking?: boolean;
  server: { engine: string; state: 'off' | 'warming' | 'ready' | 'error'; progress: number; stage: string; error: string };
  inputs?: { name: string; bluetooth: boolean; default: boolean }[];
  input?: string;
}

async function call(path: string, method: 'GET' | 'POST', body?: unknown): Promise<LiveStatus | null> {
  try {
    const headers: Record<string, string> = { ...(await soulAuthHeaders()) };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch(`${getSoulBaseUrl()}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return r.ok ? ((await r.json()) as LiveStatus) : null;
  } catch {
    return null;
  }
}

export const liveStatus = () => call('/live/status', 'GET');
export const liveWarm = (engine: LiveEngine) => call('/live/warm', 'POST', { engine });
export const liveUnload = () => call('/live/unload', 'POST');
export const liveStop = () => call('/live/stop', 'POST');

export interface LiveCharacter { name: string; persona: string; voice?: string; agentId?: string }
const MALE_IDS = new Set(['mark', 'chris', 'kevin_custom']);

/** Starts a conversation with the current character (the model loads first if it is not warm yet). */
export function liveStart(character: LiveCharacter, userName: string) {
  const p = getLivePrefs();
  return call('/live/start', 'POST', {
    engine: p.engine,
    talk_over: p.headphones,
    backchannel: p.backchannel,
    input_device: p.mic || null,
    user_name: userName,
    character: {
      name: character.name,
      persona: character.persona,
      voice: character.voice,
      gender: character.agentId && MALE_IDS.has(character.agentId) ? 'male' : 'female',
    },
  });
}

/** Polls soul's live status every `ms` while `active` (Settings open, or a model warming). */
export function useLiveStatus(active: boolean, ms = 700): LiveStatus | null {
  const [st, setSt] = useState<LiveStatus | null>(null);
  useEffect(() => {
    if (!active) return;
    let stop = false;
    const tick = async () => {
      const s = await liveStatus();
      if (!stop) setSt(s);
    };
    void tick();
    const id = window.setInterval(tick, ms);
    return () => { stop = true; window.clearInterval(id); };
  }, [active, ms]);
  return st;
}

/** App-level: keeps the model warm while the setting is on (and on the chosen engine), frees it when it is off. */
export function useLiveSpeechWarmer(soulReady: boolean): void {
  const p = useLivePrefs();
  const wasOn = useRef(false);
  useEffect(() => {
    if (!LIVE_SPEECH_AVAILABLE || !soulReady) return;
    if (p.enabled) void liveWarm(p.engine);
    else if (wasOn.current) void liveUnload();     // only on a real on -> off, never at startup
    wasOn.current = p.enabled;
  }, [p.enabled, p.engine, soulReady]);
}
