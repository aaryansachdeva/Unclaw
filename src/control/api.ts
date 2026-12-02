// Dev control center: soul's /dev routes (soul/soul/dev_control.py) and the descriptor path to the character.
import { getSoulBaseUrl, initSoulBase, soulAuthHeaders } from '../services/soulBase';

export interface HeadKey { t: number; yaw: number; pitch: number; roll: number }
export interface HeadTrack { fps: number; yaw: number[]; pitch: number[]; roll: number[] }
export type Gains = Record<string, number>;
export interface PoseTuning { intensity?: number; head?: { yaw?: number; pitch?: number; roll?: number }; channels?: Gains }
export interface GestureTuning {
  intensity?: number; speed?: number; head?: HeadKey[]; head_track?: HeadTrack | null;
  trim?: [number, number]; channels?: Gains; smooth?: number;
}
export interface TakeTuning { trim?: [number, number]; channels?: Gains; smooth?: number }
/** Speech-time mouth mixing (soul _combine / _scale_expression_speech_mouth). */
export interface SpeechMix {
  mode?: 'additive' | 'blend' | 'split' | 'replace';
  jaw?: number; lips?: number;                 // blend: share of the expression on jaw / lips
  mouth_mix?: number; lip_mix?: number; jaw_mix?: number; surprise_jaw?: number;   // additive / split tiers
}
export interface Tuning {
  version?: number;
  poses?: Record<string, PoseTuning>;
  gestures?: Record<string, GestureTuning>;
  takes?: Record<string, TakeTuning>;
  speech?: SpeechMix;
  /** How raw take head rotation maps onto the rig: per-axis sign and a gain (defaults 1). */
  take_head?: { gain?: number; sign?: [number, number, number] };
}
export interface Catalog {
  fps: number;
  channels: string[];
  poses: { name: string; group: 'emotion' | 'accent'; top: [string, number][]; take?: string }[];
  gestures: { name: string; seconds: number; take?: string; auto_trim: [number, number]; env: number[] }[];
  takes: { name: string; label: string; seconds: number; head_range_deg: [number, number, number]; auto_trim: [number, number]; env: number[] }[];
  body: Record<'doIdle' | 'doTalking' | 'doAction' | 'doGesture', string[]>;
  tuning: Tuning;
  tuning_path: string;
  hold: boolean;
}
export interface Plot { fps: number; channels: Record<string, number[]> }
export interface ClipSpec {
  kind: 'pose' | 'gesture' | 'take' | 'custom';
  name?: string;
  tuning?: PoseTuning | GestureTuning | TakeTuning;
  hold_s?: number;
  ease_s?: number;
  mirror?: boolean;
  blinks?: boolean;
  channels?: Record<string, number>;
  take?: { start_s?: number; end_s?: number; head?: boolean; gain?: number; sign?: number[] };
  play?: boolean;
}

let ready: Promise<unknown> | null = null;

export async function soul<T>(path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', body?: unknown, keepalive = false): Promise<T> {
  ready ??= initSoulBase();
  await ready;
  const headers: Record<string, string> = { ...(await soulAuthHeaders()) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${getSoulBaseUrl()}${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), keepalive,
  });
  if (!r.ok) {
    let detail = `${r.status}`;
    try { detail = (await r.json()).detail ?? detail; } catch { /* not json */ }
    throw new Error(`${path}: ${detail}`);
  }
  return (await r.json()) as T;
}

export const getCatalog = () => soul<Catalog>('/dev/catalog');
export interface PlayResult { id?: string; duration: number; plot: Plot; base_peaks?: Record<string, number> }
export const playClip = (spec: ClipSpec) => soul<PlayResult>('/dev/face/play', 'POST', spec);
export const faceNeutral = () => soul<{ ok: boolean }>('/dev/face/neutral', 'POST');
export const saveTuning = (t: Tuning) => soul<{ ok: boolean; path: string }>('/dev/tuning', 'PUT', t);
export const saveSpeech = (sp: SpeechMix) => soul<{ ok: boolean; speech: SpeechMix }>('/dev/speech', 'PUT', sp);
export const setHold = (on: boolean, keepalive = false) => soul<{ hold: boolean }>('/dev/hold', 'POST', { on }, keepalive);
export const takeHead = (gesture: string, gain: number, sign: number[]) =>
  soul<{ take: string; window: [number, number]; head_track: HeadTrack; range_deg: [number, number, number] }>(
    `/dev/gesture/${encodeURIComponent(gesture)}/take_head?gain=${gain}&sign=${sign.join(',')}`);

/** Talk test: the main window speaks `text` with `mood` through the normal speech path. */
export function talk(text: string, mood?: string): void {
  window.electronAPI?.control?.sendUE({ __control: 'speak', text, mood });
}

/** A UI descriptor for the character (body clips, neck posture), sent through the main window's connection. */
export function sendUE(descriptor: Record<string, unknown>): void {
  window.electronAPI?.control?.sendUE(descriptor);
}

/** Same smoothstep-between-keys evaluation as soul's expression.head_keys_track. */
export function evalKeys(keys: HeadKey[], t: number): [number, number, number] {
  const ks = [...keys].sort((a, b) => a.t - b.t);
  if (!ks.length) return [0, 0, 0];
  const v = (k: HeadKey): [number, number, number] => [k.yaw, k.pitch, k.roll];
  if (t <= ks[0].t) return v(ks[0]);
  for (let i = 0; i < ks.length - 1; i++) {
    const a = ks[i], b = ks[i + 1];
    if (t >= a.t && t <= b.t && b.t > a.t) {
      const u = (t - a.t) / (b.t - a.t), s = u * u * (3 - 2 * u);
      return [a.yaw + (b.yaw - a.yaw) * s, a.pitch + (b.pitch - a.pitch) * s, a.roll + (b.roll - a.roll) * s];
    }
  }
  return v(ks[ks.length - 1]);
}

export function evalTrack(track: HeadTrack | null | undefined, t: number): [number, number, number] {
  if (!track || !track.yaw.length) return [0, 0, 0];
  const i = t * track.fps, i0 = Math.max(0, Math.min(track.yaw.length - 1, Math.floor(i)));
  const i1 = Math.min(track.yaw.length - 1, i0 + 1), f = Math.min(1, Math.max(0, i - i0));
  const at = (c: number[]) => c[i0] + (c[i1] - c[i0]) * f;
  return [at(track.yaw), at(track.pitch), at(track.roll)];
}

// Presence clips (listening sounds, reactions, thinking fillers): soul/presence.py.
export interface PresenceClip { id: string; category: string; text: string; mood: string; model: string; duration: number; heard?: string }
export interface PresenceLibrary { character: string; categories: Record<string, number>; clips: PresenceClip[]; voice?: string; generated?: string }

export const presenceCharacters = () => soul<{ characters: string[] }>('/presence/characters');
export const presenceLibrary = (character: string) =>
  soul<PresenceLibrary>(`/presence/clips?character=${encodeURIComponent(character)}&detail=true`);

/** Play a clip (or a take from a category, as the app would) through her face, via the main window's connection. */
export async function playPresence(character: string, pick: { clip?: string; category?: string }): Promise<{ id: string; text: string; duration: number }> {
  const job = await soul<{ id: string; mood?: string; behavior?: string; response?: string; duration?: number; presence?: { clip: string } }>(
    '/presence/play', 'POST', { character, clip: pick.clip ?? '', category: pick.category ?? '' });
  const text = job.response ?? '';
  sendUE({
    EventType: 'respond_with_mood_server',
    JobId: job.id,
    Mood: job.mood ?? 'neutral',
    Response: btoa(unescape(encodeURIComponent(text))),
    Behavior: job.behavior ?? '',
  });
  return { id: job.presence?.clip ?? job.id, text, duration: job.duration ?? 0 };
}
