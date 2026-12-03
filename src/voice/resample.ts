// Streaming resampler from the mic context's rate to 16 kHz, shared by VoiceController and StreamingTranscriber.
//
// The earlier resampler interpolated linearly with no low-pass, so on this Mac's 48 kHz context everything between
// 8 and 24 kHz (consonant hiss: s, f, th, t, k) folded back into the speech band as noise, which smears the very sounds
// that tell words apart. Here a windowed-sinc FIR (63 taps, Blackman, cutoff 7.4 kHz) runs at the input rate first, then
// the filtered signal is interpolated at 16 kHz. State (filter history, fractional read position) carries across frames,
// so frame boundaries are seamless. Cost at 48 kHz: about 3 M multiply-adds a second.

export const TARGET_RATE = 16_000;
const TAPS = 63;
const CUTOFF_HZ = 7_400;

function designLowpass(inRate: number): Float32Array {
  const h = new Float32Array(TAPS);
  const m = (TAPS - 1) / 2;
  const fc = CUTOFF_HZ / inRate;                 // cycles per sample
  let sum = 0;
  for (let n = 0; n < TAPS; n++) {
    const x = n - m;
    const sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * n) / (TAPS - 1)) + 0.08 * Math.cos((4 * Math.PI * n) / (TAPS - 1));
    h[n] = sinc * w;
    sum += h[n];
  }
  for (let n = 0; n < TAPS; n++) h[n] /= sum;
  return h;
}

export class Resampler16k {
  readonly needed: boolean;
  private readonly step: number;
  private readonly taps: Float32Array | null;
  private hist: Float32Array;
  private pos = 0;   // fractional read index into the current (filtered) frame
  private prev = 0;  // last filtered sample of the previous frame

  constructor(inRate: number) {
    this.needed = inRate !== TARGET_RATE;
    this.step = inRate / TARGET_RATE;
    this.taps = inRate > TARGET_RATE ? designLowpass(inRate) : null;
    this.hist = new Float32Array(this.taps ? TAPS - 1 : 0);
  }

  process(frame: Float32Array): Float32Array {
    if (!this.needed) return frame;
    const x = this.taps ? this.filter(frame) : frame;
    const step = this.step;
    const n = x.length;
    const out = new Float32Array(Math.ceil((n - this.pos) / step) + 1);
    let k = 0;
    let pos = this.pos;
    while (pos < n) {
      const i = Math.floor(pos);
      const frac = pos - i;
      const a = i < 0 ? this.prev : x[i];
      const j = i + 1;
      const b = j < 0 ? this.prev : (j < n ? x[j] : x[n - 1]);
      out[k++] = a + (b - a) * frac;
      pos += step;
    }
    this.pos = pos - n;
    this.prev = x[n - 1];
    return out.subarray(0, k);
  }

  private filter(frame: Float32Array): Float32Array {
    const taps = this.taps!;
    const H = TAPS - 1;
    const n = frame.length;
    const buf = new Float32Array(H + n);
    buf.set(this.hist, 0);
    buf.set(frame, H);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let t = 0; t < TAPS; t++) acc += taps[t] * buf[i + t];
      out[i] = acc;
    }
    this.hist = buf.slice(n);
    return out;
  }
}
