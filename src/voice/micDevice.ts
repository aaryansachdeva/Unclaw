// Which microphone voice mode and push-to-talk listen on (2026-12-03). Stored per device (localStorage): mics differ
// between machines.
//
// Without this the app always used the macOS default input, and macOS makes AirPods the default the moment they
// connect. Using a Bluetooth headset's mic switches the link to its call profile: narrowband, heavily compressed
// speech (bad for transcription), and her voice in the user's ears drops to call quality too. So the default, 'auto',
// skips Bluetooth headset mics whenever another real mic is present (a USB mic first, then the Mac's own), which keeps
// the AirPods for listening at full quality. 'default' follows macOS; anything else is a specific device the user
// picked, matched by id and then by name (ids can change across reconnects), falling back to 'auto' when it is gone.

const PREF_KEY = 'unclaw.mic';

export interface MicInfo {
  id: string;
  label: string;
  bluetooth: boolean;
  builtIn: boolean;
}

interface MicPref { mode: 'auto' | 'default' | 'device'; id?: string; label?: string }

// Chromium on macOS ends each label with the transport: "(Bluetooth)", "(Built-in)", "(Virtual)", "(Aggregate)", or a
// USB vendor:product id such as "Razer Seiren X (1532:0511)". Devices with none (e.g. "ARS Microphone", transport
// Unknown in System Information) are system or app devices, not mics to pick automatically.
const BLUETOOTH = /\(bluetooth\)|airpods|beats|buds|hands-?free|powerbeats/i;
const BUILT_IN = /\(built-?in\)/i;
const USB = /\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i;
// Virtual and aggregate devices: never a sensible pick on its own.
const VIRTUAL = /blackhole|soundflower|loopback|virtual|zoomaudio|zoom audio|teams|aggregate|multi-output|silent|unclaw|krisp|obs/i;

export function getMicPref(): MicPref {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (raw) {
      const p = JSON.parse(raw) as MicPref;
      if (p && (p.mode === 'auto' || p.mode === 'default' || p.mode === 'device')) return p;
    }
  } catch { /* fall through */ }
  return { mode: 'auto' };
}

export function setMicPref(p: MicPref): void {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

/** Real input devices (no 'default'/'communications' aliases). Labels are empty until mic permission is granted. */
export async function listMics(): Promise<MicInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all
    .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map((d) => ({ id: d.deviceId, label: d.label, bluetooth: BLUETOOTH.test(d.label), builtIn: BUILT_IN.test(d.label) }));
}

/** The label of the macOS default input, from Chromium's "Default - <name>" alias. */
async function defaultLabel(): Promise<string> {
  const all = await navigator.mediaDevices.enumerateDevices();
  const d = all.find((x) => x.kind === 'audioinput' && x.deviceId === 'default');
  return (d?.label ?? '').replace(/^default\s*-\s*/i, '');
}

/** Which device to open, and why (for the console). null id = let macOS pick (the default input). */
export async function chooseMic(): Promise<{ id: string | null; why: string }> {
  try {
    const pref = getMicPref();
    if (pref.mode === 'default') return { id: null, why: 'system default (setting)' };
    const mics = await listMics();
    if (pref.mode === 'device') {
      const hit = mics.find((m) => m.id === pref.id) ?? mics.find((m) => !!pref.label && m.label === pref.label);
      if (hit) return { id: hit.id, why: `${hit.label} (setting)` };
    }
    const def = await defaultLabel();
    if (!BLUETOOTH.test(def)) return { id: null, why: `system default: ${def || 'unknown'}` };
    const usable = mics.filter((m) => !m.bluetooth && !VIRTUAL.test(m.label));
    const pick = usable.find((m) => USB.test(m.label)) ?? usable.find((m) => m.builtIn);
    if (!pick) return { id: null, why: `system default: ${def} (no other mic)` };
    return { id: pick.id, why: `${pick.label} (auto: skipped ${def}, a Bluetooth headset mic)` };
  } catch {
    return { id: null, why: 'system default (device list unavailable)' };
  }
}

/** getUserMedia audio constraint for the chosen mic ({} for the default). Logs the choice. */
export async function micConstraint(): Promise<MediaTrackConstraints> {
  const { id, why } = await chooseMic();
  console.info(`[voice] mic: ${why}`);
  return id ? { deviceId: { exact: id } } : {};
}
