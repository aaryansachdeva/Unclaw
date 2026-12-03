// Top-level orchestrator. Owns:
//   - the AudioContext + worklet feeding 32 ms frames
//   - a 30 s ring buffer of the last raw audio
//   - the Silero VAD session and prosody engine
//   - the endpointer state machine
//   - one Whisper transcription per utterance, fired on endpoint
//   - barge-in / AI-speaking awareness
//
// External contract is intentionally tiny: `start({ ... })`, `stop()`,
// and a stream of "events" you can subscribe to. The React hook on top
// (useVoiceAgent) maps those events into hook state.

import {
  AI_SPEECH_TAIL_MS,
  BARGE_IN_FRAMES,
  BARGE_IN_PROB,
  BARGE_PRE_ROLL_MS,
  BARGE_PROBE_MS,
  BARGE_REPROBE_GAP_MS,
  FRAME_SIZE,
  MIN_UTTERANCE_PEAK,
  PRE_ROLL_MS,
  TURN_CHECK_AFTER_MS,
  TURN_COMPLETE_P,
  TURN_RECHECK_AFTER_MS,
  RING_BUFFER_SAMPLES,
  SAMPLE_RATE,
} from './constants';
import { Endpointer, type EndpointerState } from './endpointer';
import { ProsodyEngine, type ProsodySnapshot } from './prosodyEngine';
import { SileroVAD, preloadVAD } from './vadEngine';
import { Resampler16k } from './resample';
import { micConstraint } from './micDevice';
// Whisper-batch ASR was removed; Moonshine streaming is the only path.
// (whisperClient.ts deleted 2026-08-22; see git history.)

// --- public event surface ---------------------------------------------
//
// 'state' fires on every endpointer state transition. The hook on top
// derives isUserSpeaking / silenceCountdown / etc. from it. This is the
// single source of truth for UI; we deliberately don't ship separate
// speechStart/speechEnd events because they can be derived from state
// transitions and the redundancy made it easy to forget one of them
// (see git log: speechStart was previously unreachable for ~3 weeks).

export type VoiceEvent =
  | { kind: 'state'; state: EndpointerState }
  | { kind: 'frame'; vadProb: number; smoothedProb: number; prosody: ProsodySnapshot }
  | { kind: 'silenceTimer'; requiredMs: number; elapsedMs: number }
  | { kind: 'transcript'; text: string; durationS: number; totalMs: number }
  | { kind: 'transcribing'; pending: boolean }
  | { kind: 'bargeIn' }
  | { kind: 'error'; message: string };

export type VoiceListener = (ev: VoiceEvent) => void;

/** Subset of StreamingTranscriber's API that VoiceController needs.
 *  Defined as a structural interface so this module doesn't import
 *  the streaming client (keeps the dependency direction clean). */
export interface StreamingFeed {
  startFeed(mode: 'continuous' | 'push'): Promise<void>;
  pushFrame(samples: Float32Array): void;
  finalize(): Promise<string>;
  stop(): Promise<void>;
  /** Smart Turn: P(the turn heard so far is complete), -1 if unavailable. Optional: without it, silence rules only. */
  checkTurn?(timeoutMs?: number): Promise<number>;
}

export interface VoiceControllerOptions {
  /** Hook that returns whether AI is currently producing audio. */
  isAISpeaking: () => boolean;
  /** When provided, VoiceController routes every audio frame to this
   *  streaming transcriber while the user is speaking, and reads the
   *  final transcription from `finalize()` instead of calling Whisper.
   *  Returns the live committed/tentative text via the transcriber's
   *  own event stream (subscribed by the React layer). */
  streaming?: StreamingFeed;
}

/** Audio before the VAD's onset that goes to the transcriber with each turn (see processFrame). */
const STREAM_PRE_ROLL_SAMPLES = Math.round(0.45 * SAMPLE_RATE);

export class VoiceController {
  private listeners = new Set<VoiceListener>();
  private opts: VoiceControllerOptions;

  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private mediaStream: MediaStream | null = null;
  private worklet = new Worklet(); // wraps the message handler closure

  // Rate adaptation. Silero VAD (and the streaming transcriber we feed) both
  // require exactly 16 kHz. We ASK the AudioContext for 16 kHz, but some Core
  // Audio setups ignore the hint — notably this Mac's UnclawSilentSink driver,
  // which forces 48 kHz. So when the context comes back at another rate we
  // resample worklet frames to 16 kHz on the fly (continuous linear resampler,
  // identical to streamingClient's), then RE-CHUNK to exactly FRAME_SIZE (512)
  // samples before handing them to processFrame — vadEngine.probe() throws on
  // any other length. Previously this class hard-threw on a non-16 kHz context,
  // which is why continuous voice mode was dead on this machine.
  private _rs: Resampler16k | null = null;   // set when the context isn't 16 kHz (anti-aliased, see resample.ts)
  // 16 kHz accumulator: resampled samples pile up here and drain out in
  // exact 512-sample frames.
  private _acc = new Float32Array(FRAME_SIZE * 8);
  private _accLen = 0;

  // Ring buffer of last RING_BUFFER_SAMPLES samples (Float32, [-1, 1]).
  private ring = new Float32Array(RING_BUFFER_SAMPLES);
  private ringWriteIdx = 0;     // next sample idx to write
  private ringFilled = 0;       // total samples written ever (monotonic)

  private vad = new SileroVAD();
  private prosody = new ProsodyEngine();
  private endpointer = new Endpointer();

  /** Last endpointer state we saw — used to detect transitions. */
  private prevState: EndpointerState = 'idle';

  // Smart Turn checks for the current pause: how many were asked, whether one is out, and an epoch that invalidates
  // answers once the user speaks again or the turn ends.
  /** Muted by the user (voice mode stays on): the mic track is disabled and frames are ignored. */
  private muted = false;

  private turnChecks = 0;
  private turnCheckInFlight = false;
  private turnEpoch = 0;

  private inFlightTranscriptionId = 0;
  /** Per-utterance counter for log correlation. */
  private finalFireCounter = 0;

  // Conversational pacing — average ms between user turns.
  private lastTurnEndedAtMs = 0;
  private lastTurnPaceMs = 0;
  // Cold-start grace: ms since the AI finished speaking.
  private lastAIFinishedAtMs = 0;

  // Diagnostic: per-second peak VAD prob + peak RMS so we can tell from
  // the console whether the mic stream is silent (rms ~ 0), VAD is
  // miscalibrated (rms healthy, prob never high), or we're firing fine.
  private diagWindowFrames = 0;
  private diagPeakProb = 0;
  private diagPeakRms = 0;

  // Barge-in tracking when AI is talking.
  private bargeInFrames = 0;
  /** A barge-in candidate is being transcribed for the host to confirm (0 = none); see confirmBargeIn. */
  private probeStartedAt = 0;
  private probeEndedAt = 0;

  // AI-speech gate. `opts.isAISpeaking()` is an open-loop estimate (see
  // AI_SPEECH_TAIL_MS), so we latch it: any frame where it reads true
  // pushes the gate deadline out by the hangover. The gate is closed
  // only once that deadline passes, which covers dispatch→playback
  // latency and speaker/AEC decay at the tail of a reply.
  private aiGateUntilMs = 0;
  /** Was the gate active on the previous frame? Detects entry/exit. */
  private aiGateWasActive = false;

  // Streaming-feed lifecycle. The streaming WS opens lazily at the
  // start of each utterance and closes after finalize. Tracking the
  // open promise + active flag keeps frame pushes from racing the
  // handshake and from leaking after a stop.
  private streamingOpen = false;
  private streamingOpenPromise: Promise<void> | null = null;

  private running = false;

  constructor(opts: VoiceControllerOptions) {
    this.opts = opts;
  }

  on(listener: VoiceListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(ev: VoiceEvent): void {
    for (const l of this.listeners) {
      try { l(ev); } catch (err) { console.error('[voice] listener threw', err); }
    }
  }

  /** Start mic capture + VAD pipeline. Idempotent. */
  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.muted = false;          // every voice session starts listening
    console.info('[voice] start() — preloading Silero VAD + requesting mic');

    try {
      // Pre-load model in parallel with mic permission grant.
      const vadInitP = (async () => {
        try {
          await preloadVAD();
          await this.vad.init();
          console.info('[voice] Silero VAD ready');
        } catch (err) {
          console.error('[voice] Silero load failed (check ./silero_vad.onnx + ORT wasm CDN reachable):', err);
          throw err;
        }
      })();

      // Browsers honor sampleRate hints best-effort. With a 16 kHz hint
      // most modern browsers give us 16 kHz directly; otherwise the
      // AudioContext does the resample for us before the worklet sees it.
      try {
        this.mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(await micConstraint()),   // skips a Bluetooth headset mic (AirPods) when a better one is present
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
            sampleRate: SAMPLE_RATE,
          } as MediaTrackConstraints,
        });
        const track = this.mediaStream.getAudioTracks()[0];
        console.info('[voice] mic granted:',
          track?.label, track?.getSettings?.());
      } catch (err) {
        console.error('[voice] getUserMedia failed (mic permission?):', err);
        throw err;
      }

      // Constructing the AudioContext at 16 kHz lets the worklet receive
      // frames at the rate Silero wants. If the device only supports 48 kHz,
      // the browser will downsample for us at the input boundary.
      // Some platforms refuse a 16 kHz AudioContext outright (Safari, certain
      // Linux configs). Fall back to the device's default rate and let the
      // worklet receive whatever rate; we'll resample via the AudioContext
      // when constructing the MediaStreamSource.
      try {
        this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
      } catch (err) {
        console.warn('[voice] 16kHz AudioContext rejected, falling back:', err);
        this.ctx = new AudioContext({ latencyHint: 'interactive' });
      }
      // The context may not honor the 16 kHz hint (this Mac's UnclawSilentSink
      // driver forces 48 kHz). Rather than bail — which killed continuous voice
      // mode entirely — set up an on-the-fly resampler to 16 kHz. Frames get
      // resampled + re-chunked to exactly FRAME_SIZE in the worklet onmessage
      // handler below. Reset the resampler state for this session.
      const actualRate = this.ctx.sampleRate;
      this._rs = actualRate !== SAMPLE_RATE ? new Resampler16k(actualRate) : null;
      this._accLen = 0;
      this.endpointer.setTurnMode(typeof this.opts.streaming?.checkTurn === 'function');
      console.info(
        '[voice] AudioContext at', actualRate, 'Hz',
        this._rs ? `→ resampling to ${SAMPLE_RATE}Hz (anti-aliased)` : '(native 16k)',
      );

      try {
        // RELATIVE path (`./`), not absolute (`/`). See vadEngine.ts +
        // services/onboardingAudio.ts for the same Electron file:// trap.
        await this.ctx.audioWorklet.addModule('./voice-worklet.js');
      } catch (err) {
        console.error('[voice] worklet load failed (is ./voice-worklet.js served?):', err);
        throw err;
      }
      const source = this.ctx.createMediaStreamSource(this.mediaStream);
      this.node = new AudioWorkletNode(this.ctx, 'voice-capture-worklet', {
        numberOfInputs: 1,
        // Output 1 silent channel so the audio graph has a complete path
        // to destination. Without this Chromium/Electron will sometimes
        // skip calling process() entirely.
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: 'explicit',
      });
      let frameCount = 0;
      this.node.port.onmessage = (e) => {
        const msg = e.data;
        if (msg && msg.kind === 'frame') {
          frameCount += 1;
          // Telemetry: prove frames are flowing without spamming the log.
          if (frameCount === 1) console.info('[voice] first audio frame');
          else if (frameCount % 150 === 0) console.debug('[voice] frame', frameCount);
          // Resample to 16 kHz if the context isn't already there, then drain
          // exact FRAME_SIZE (512-sample) frames into processFrame.
          const in16k = this._rs ? this._rs.process(msg.samples) : msg.samples;
          this.feed16k(in16k);
        }
      };

      // Wait for the VAD model BEFORE wiring the audio graph, so the very
      // first frame the worklet emits goes straight into processFrame.
      // Wiring after `source.connect(...)` would stream the first ~6
      // frames into a no-op handler and silently drop them.
      await vadInitP;
      this.worklet.handleFrame = async (samples: Float32Array) => {
        await this.processFrame(samples);
      };
      source.connect(this.node);
      // Complete the graph: silent worklet output → destination. Speaker
      // output is identically zero so no audible feedback.
      this.node.connect(this.ctx.destination);
    } catch (err) {
      this.running = false;
      this.emit({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
      await this.cleanup();
      throw err;
    }
  }

  /** Stop mic + worklet. Cancels any in-flight transcription. */
  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    // Tear down any open streaming session — the user toggled voice
    // off mid-utterance.
    if (this.streamingOpen && this.opts.streaming) {
      this.streamingOpen = false;
      this.streamingOpenPromise = null;
      try { await this.opts.streaming.stop(); } catch { /* nothing */ }
    }
    await this.cleanup();
  }

  /** Caller can mark "AI just finished" to enable cold-start grace. */
  notifyAIFinished(): void {
    this.lastAIFinishedAtMs = performance.now();
  }

  // -------------------------------------------------------------------
  //  Rate adaptation (48 kHz → 16 kHz + exact FRAME_SIZE re-chunking)
  // -------------------------------------------------------------------

  /** Append 16 kHz samples and drain exact FRAME_SIZE (512-sample) frames into
   *  processFrame. Silero VAD throws on any other length, and the streaming
   *  transcriber (fed via pushFrame inside processFrame) expects 16 kHz too.
   *  Whether the context is native 16 kHz or resampled, everything downstream
   *  sees identical 512-sample frames at a steady ~32 ms cadence. */
  private feed16k(samples: Float32Array): void {
    if (this._accLen + samples.length > this._acc.length) {
      const grown = new Float32Array(
        Math.max(this._acc.length * 2, this._accLen + samples.length),
      );
      grown.set(this._acc.subarray(0, this._accLen));
      this._acc = grown;
    }
    this._acc.set(samples, this._accLen);
    this._accLen += samples.length;

    let off = 0;
    while (this._accLen - off >= FRAME_SIZE) {
      // slice() copies — processFrame + pushFrame retain the buffer, so it must
      // not be aliased to the accumulator we're about to compact.
      const frame = this._acc.slice(off, off + FRAME_SIZE);
      off += FRAME_SIZE;
      this.worklet.handleFrame(frame).catch((err) => {
        this.emit({ kind: 'error', message: `frame handler: ${err}` });
      });
    }
    if (off > 0) {
      this._acc.copyWithin(0, off, this._accLen);
      this._accLen -= off;
    }
  }

  // -------------------------------------------------------------------
  //  Frame processor
  // -------------------------------------------------------------------
  private async processFrame(samples: Float32Array): Promise<void> {
    if (!this.running || this.muted) return;

    // 1. Push to ring buffer.
    this.writeRing(samples);

    // 2. Run VAD + prosody.
    const vadProb = await this.vad.probe(samples);
    const prosody = this.prosody.feed(samples);

    // Per-second diagnostic. Tells us at a glance whether mic is silent
    // (peak rms ~ 0), VAD is miscalibrated for this user/mic (rms fine
    // but prob stays low), or everything's working.
    if (vadProb > this.diagPeakProb) this.diagPeakProb = vadProb;
    if (prosody.rms > this.diagPeakRms) this.diagPeakRms = prosody.rms;
    this.diagWindowFrames += 1;
    if (this.diagWindowFrames >= 31) {  // ~1s at 32 ms/frame
      console.info(
        `[voice] 1s peak: vad=${this.diagPeakProb.toFixed(2)} ` +
        `rms=${this.diagPeakRms.toFixed(3)}`,
      );
      this.diagPeakProb = 0;
      this.diagPeakRms = 0;
      this.diagWindowFrames = 0;
    }

    // 3. Barge-in path: if AI is currently talking, raise the bar and only
    //    interrupt on a sustained, confident speech signal.
    const now = performance.now();
    if (this.opts.isAISpeaking()) {
      this.aiGateUntilMs = now + AI_SPEECH_TAIL_MS;
    }
    const aiGateActive = now < this.aiGateUntilMs;

    if (aiGateActive) {
      // Gate just closed over an in-flight user utterance. That only
      // happens when the AI started talking over us, and whatever the
      // endpointer holds is now unusable: resuming would keep the stale
      // speechStartTimeMs and slice an utterance window that reaches
      // back across the AI's entire reply, handing the agent its own
      // voice. Abandon the turn instead.
      if (!this.aiGateWasActive) {
        if (this.prevState !== 'idle') {
          console.info(
            `[voice] AI started speaking during user state="${this.prevState}" ` +
            `— abandoning the in-flight utterance`,
          );
        }
        this.abandonUtterance();
      }
      this.aiGateWasActive = true;

      if (vadProb >= BARGE_IN_PROB) this.bargeInFrames += 1;
      else this.bargeInFrames = 0;

      // Barge-in, 2026-12-03. Strong speech while she talks may be the user cutting in or her own voice leaking
      // into the mic, and VAD can't tell which. So transcribe it (from BARGE_PRE_ROLL_MS before, so the first word is
      // kept) and let the host judge the words: confirmBargeIn() hands this straight over as the user's turn; no
      // confirmation within BARGE_PROBE_MS and it is dropped. The gate stays up meanwhile; the endpointer doesn't run.
      if (this.probeStartedAt === 0 && this.bargeInFrames >= BARGE_IN_FRAMES && this.opts.streaming
          && !this.streamingOpen && now - this.probeEndedAt > BARGE_REPROBE_GAP_MS) {
        this.bargeInFrames = 0;
        this.probeStartedAt = now;
        this.streamingOpen = true;
        const pre = this.ringTail(Math.round((BARGE_PRE_ROLL_MS / 1000) * SAMPLE_RATE) + samples.length);
        if (pre.length > samples.length) this.opts.streaming.pushFrame(pre.subarray(0, pre.length - samples.length));
        this.streamingOpenPromise = this.opts.streaming.startFeed('continuous').catch((err) => {
          this.streamingOpen = false;
          this.streamingOpenPromise = null;
          console.warn('[voice] barge-in feed failed', err);
        });
        console.info('[voice] barge-in candidate: transcribing to check');
        this.emit({ kind: 'bargeIn' });
      }
      if (this.probeStartedAt > 0) {
        if (now - this.probeStartedAt > BARGE_PROBE_MS) {
          console.info('[voice] barge-in not confirmed (her own voice or noise)');
          this.probeEndedAt = now;
          this.abandonUtterance();   // closes the feed, clears the probe
        } else if (this.streamingOpen && this.opts.streaming) {
          this.opts.streaming.pushFrame(samples);
        }
      }
      // While the gate is up, don't run the endpointer — it would
      // false-trigger on the avatar's own voice bleeding into the mic.
      this.emit({ kind: 'frame', vadProb, smoothedProb: this.vad.smoothedProb, prosody });
      return;
    }

    if (this.aiGateWasActive) {
      // Gate just lifted. Start the user's turn from a clean slate so no
      // avatar audio captured during the hangover can seed an utterance.
      this.aiGateWasActive = false;
      this.abandonUtterance();
    }

    this.bargeInFrames = 0;

    // 4. Endpointer step.
    const snap = this.endpointer.feed({
      vadProb,
      prosody,
      msSinceAIFinished: this.lastAIFinishedAtMs > 0
        ? performance.now() - this.lastAIFinishedAtMs : 0,
      recentTurnPaceMs: this.lastTurnPaceMs,
    });

    this.emit({ kind: 'frame', vadProb, smoothedProb: this.vad.smoothedProb, prosody });

    // State transitions drive UI. We emit `state` ON CHANGE and
    // `silenceTimer` only while trailing — the hook resets the
    // countdown UI on any transition out of trailing.
    if (snap.state !== this.prevState) {
      const wasState = this.prevState;
      this.prevState = snap.state;
      this.emit({ kind: 'state', state: snap.state });
      if (snap.state !== 'trailing') {
        this.turnEpoch += 1;
        this.turnChecks = 0;
        this.turnCheckInFlight = false;
      }

      // Open the streaming feed at the moment the user starts
      // speaking. We open ONCE per utterance and close in handleEnded
      // (after finalize). 'armed' is the first non-idle state — it
      // means VAD has seen sustained speech onset.
      if (this.opts.streaming
          && wasState === 'idle'
          && (snap.state === 'armed' || snap.state === 'speech')
          && !this.streamingOpen) {
        this.streamingOpen = true;
        // The VAD confirms speech a few frames after it starts, so the first syllables are already behind us here.
        // Hand the transcriber the last STREAM_PRE_ROLL_MS of audio before this frame (queued until the socket opens),
        // or the first word of every turn gets clipped ("what's the weather" heard as "the weather").
        const preRoll = this.ringTail(STREAM_PRE_ROLL_SAMPLES + samples.length);
        if (preRoll.length > samples.length) {
          this.opts.streaming.pushFrame(preRoll.subarray(0, preRoll.length - samples.length));
        }
        this.streamingOpenPromise = this.opts.streaming
          .startFeed('continuous')
          .catch((err) => {
            this.streamingOpen = false;
            this.streamingOpenPromise = null;
            console.warn('[voice] streaming startFeed failed', err);
          });
      }
    }

    // While the streaming WS is open, push every frame through it.
    // pushFrame() is a no-op until the WS handshake completes, so
    // we don't need to await the open promise on the hot path.
    if (this.opts.streaming && this.streamingOpen) {
      this.opts.streaming.pushFrame(samples);
    }

    // End of turn: once the user has been quiet briefly, ask Smart Turn whether they sound finished (and once more
    // after a longer pause if they didn't). The answer sets the endpointer's silence budget for this pause.
    const feed = this.opts.streaming;
    if (snap.state === 'trailing' && feed?.checkTurn && this.streamingOpen && !this.turnCheckInFlight) {
      const hint = this.endpointer.turnHintValue;
      const quiet = snap.silenceElapsedMs;
      const first = this.turnChecks === 0 && hint === undefined && quiet >= TURN_CHECK_AFTER_MS;
      const again = this.turnChecks === 1 && typeof hint === 'number' && hint < TURN_COMPLETE_P
        && quiet >= TURN_RECHECK_AFTER_MS;
      if (first || again) {
        this.turnChecks += 1;
        this.turnCheckInFlight = true;
        const epoch = this.turnEpoch;
        const askedAt = performance.now();
        void feed.checkTurn(450).then((p) => {
          if (epoch !== this.turnEpoch) return;     // they spoke again, or the turn already ended
          this.turnCheckInFlight = false;
          this.endpointer.setTurnHint(p < 0 ? null : p);
          console.info(`[voice] turn check ${this.turnChecks}: p=${p.toFixed(2)} after ${Math.round(quiet)} ms quiet `
            + `(${Math.round(performance.now() - askedAt)} ms)`);
        });
      }
    }

    if (snap.state === 'trailing') {
      this.emit({
        kind: 'silenceTimer',
        requiredMs: snap.silenceRequiredMs,
        elapsedMs: snap.silenceElapsedMs,
      });
    }

    if (snap.justEnded) {
      // Snapshot the ring write position and the trailing-silence amount
      // RIGHT NOW, at speech-end. handleEnded runs as a microtask and
      // more frames may land in the ring before it executes — without
      // these snapshots, the slice would drift later in the buffer (i.e.
      // grab even more silence) on every invocation.
      const ringFilledAtEnd = this.ringFilled;
      const trailingSilenceMs = snap.silenceElapsedMs;
      this.handleEnded(
        snap.utteranceMs,
        trailingSilenceMs,
        ringFilledAtEnd,
      ).catch((err) => {
        this.emit({ kind: 'error', message: `endpoint handler: ${err}` });
      });
    }
  }

  // -------------------------------------------------------------------
  //  Transcription
  // -------------------------------------------------------------------

  /** Reset every per-utterance subsystem and notify UI we're back to idle. */
  /** Mute or unmute the mic without leaving voice mode. Muting drops any turn in progress (nothing half-heard is
   *  sent) and disables the track, so not even silence-level audio is processed. */
  setMuted(m: boolean): void {
    if (this.muted === m) return;
    this.muted = m;
    for (const t of this.mediaStream?.getAudioTracks() ?? []) t.enabled = !m;
    this.abandonUtterance();
    console.info(`[voice] mic ${m ? 'muted' : 'unmuted'}`);
  }

  get isMuted(): boolean { return this.muted; }

  /** Is a barge-in candidate waiting for the host's verdict? */
  get bargeProbeActive(): boolean { return this.probeStartedAt > 0; }

  /** The host heard words that are the user's, not hers, and has stopped her: open the mic and carry on with the
   *  transcriber feed already running as the user's turn (nothing they said so far is lost). */
  confirmBargeIn(): boolean {
    if (this.probeStartedAt === 0) return false;
    const since = performance.now() - this.probeStartedAt + BARGE_PRE_ROLL_MS * 0.5;
    this.probeStartedAt = 0;
    this.probeEndedAt = performance.now();
    this.aiGateUntilMs = 0;
    this.aiGateWasActive = false;   // the gate-lift branch would otherwise abandon this turn
    this.endpointer.forceSpeech(since);
    console.info('[voice] barge-in confirmed: their turn');
    return true;
  }

  private resetForNextUtterance(): void {
    this.endpointer.reset();
    this.vad.reset();
    this.prosody.reset();
    if (this.prevState !== 'idle') {
      this.prevState = 'idle';
      this.emit({ kind: 'state', state: 'idle' });
    }
  }

  /** Throw away the in-flight turn without transcribing it.
   *
   *  Used at both edges of the AI-speech gate. Beyond the endpointer
   *  reset this MUST close any streaming session: the WS is opened on
   *  the idle→armed transition and only ever closed in handleEnded, so
   *  a turn abandoned before endpointing would leave the socket open
   *  and the next utterance would reuse a feed already primed with the
   *  abandoned audio. */
  private abandonUtterance(): void {
    this.resetForNextUtterance();
    this.bargeInFrames = 0;
    this.probeStartedAt = 0;
    if (this.streamingOpen && this.opts.streaming) {
      const feed = this.opts.streaming;
      const pending = this.streamingOpenPromise;
      this.streamingOpen = false;
      this.streamingOpenPromise = null;
      // Wait out the handshake before stopping — calling stop() on a
      // half-open socket leaves the server session dangling.
      void Promise.resolve(pending)
        .then(() => feed.stop())
        .catch(() => { /* already gone */ });
    }
  }

  private async handleEnded(
    durationMs: number,
    trailingSilenceMs: number,
    ringFilledAtEnd: number,
  ): Promise<void> {
    const audio = this.sliceUtteranceWithPreroll(
      durationMs,
      trailingSilenceMs,
      ringFilledAtEnd,
    );
    if (!audio || audio.length < SAMPLE_RATE * 0.15) {
      // Too short — ignore (likely a misfire).
      console.info(
        `[stt] endpoint fired but utterance too short ` +
        `(${audio ? (audio.length / SAMPLE_RATE).toFixed(2) : 0}s) — discarded`,
      );
      this.resetForNextUtterance();
      return;
    }

    // Pre-flight energy gate. Whisper turbo hallucinates "Thank you" /
    // "Thanks for watching" on near-silent audio. Two complementary
    // measurements:
    //   - peak: max absolute sample value across the speech portion.
    //     Robust to pause-heavy utterances ("um... ok") where the RMS
    //     averages out low even though the speaker actually said words.
    //   - rms: total energy. Useful as a sanity check + log signal.
    // We gate on PEAK, not RMS — a real spoken word always crosses
    // peak ≥ ~0.05 even on a quiet mic, while pure-silence audio is
    // bounded by the noise floor (typically ≤ 0.01).
    const preRollSamples = Math.round((PRE_ROLL_MS / 1000) * SAMPLE_RATE);
    const speechView = audio.subarray(Math.min(preRollSamples, audio.length));
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < speechView.length; i++) {
      const v = speechView[i];
      sumSq += v * v;
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
    const rms = speechView.length > 0 ? Math.sqrt(sumSq / speechView.length) : 0;

    const audioSec = audio.length / SAMPLE_RATE;
    const silenceThr = this.endpointer.currentSilenceRequiredMs;

    if (peak < MIN_UTTERANCE_PEAK) {
      console.info(
        `[stt] endpoint fired but audio too quiet ` +
        `(peak=${peak.toFixed(4)} rms=${rms.toFixed(4)} ` +
        `audio=${audioSec.toFixed(2)}s utterance=${(durationMs/1000).toFixed(2)}s) ` +
        `— discarded`,
      );
      this.resetForNextUtterance();
      return;
    }

    console.info(
      `[stt] endpoint fired  ` +
      `utterance=${(durationMs/1000).toFixed(2)}s  ` +
      `audio-with-preroll=${audioSec.toFixed(2)}s  ` +
      `peak=${peak.toFixed(3)}  rms=${rms.toFixed(3)}  ` +
      `silence-threshold-was=${silenceThr.toFixed(0)}ms`,
    );

    const ourId = ++this.inFlightTranscriptionId;
    this.emit({ kind: 'transcribing', pending: true });

    let finalText = '';
    let totalMs = 0;
    const fireId = ++this.finalFireCounter;
    console.info(
      `[stt] FINAL #${fireId}  audio=${audioSec.toFixed(2)}s (${audio.length} samples)`,
    );
    const t0 = performance.now();

    // Moonshine is the only ASR path. Audio frames were pushed to the
    // WS as they arrived; here we just ask the server for the final
    // transcription and close the streaming session. There is no
    // Whisper fallback; the guard right below is the only check.
    if (!this.opts.streaming) {
      this.emit({ kind: 'error', message: 'no streaming transcriber wired' });
      this.emit({ kind: 'transcribing', pending: false });
      this.resetForNextUtterance();
      return;
    }
    try {
      // Wait for the open handshake in case finalize lands while
      // the WS is still connecting (very fast utterances).
      if (this.streamingOpenPromise) {
        await this.streamingOpenPromise;
      }
      finalText = await this.opts.streaming.finalize();
      totalMs = performance.now() - t0;
      console.info(
        `[stt] FINAL #${fireId} resp (moonshine)  ` +
        `wall=${totalMs.toFixed(0)}ms  text="${finalText}"`,
      );
    } catch (err) {
      console.error(`[stt] FINAL #${fireId} streaming finalize failed:`, err);
      this.emit({ kind: 'error', message: `streaming finalize failed: ${err}` });
    } finally {
      try { await this.opts.streaming.stop(); } catch { /* nothing */ }
      this.streamingOpen = false;
      this.streamingOpenPromise = null;
    }

    this.emit({ kind: 'transcribing', pending: false });
    this.resetForNextUtterance();

    const now = performance.now();
    if (this.lastTurnEndedAtMs > 0) this.lastTurnPaceMs = now - this.lastTurnEndedAtMs;
    this.lastTurnEndedAtMs = now;

    if (this.inFlightTranscriptionId !== ourId) return;
    const text = finalText.trim();
    if (!text) return;
    this.emit({
      kind: 'transcript',
      text,
      durationS: audio.length / SAMPLE_RATE,
      totalMs,
    });
  }

  // -------------------------------------------------------------------
  //  Ring buffer
  // -------------------------------------------------------------------
  /** The most recent `n` samples written to the ring (fewer if it holds less), oldest first. */
  private ringTail(n: number): Float32Array {
    const have = Math.min(n, this.ringFilled, this.ring.length);
    const out = new Float32Array(have);
    let start = this.ringWriteIdx - have;
    if (start < 0) start += this.ring.length;
    const first = Math.min(have, this.ring.length - start);
    out.set(this.ring.subarray(start, start + first), 0);
    if (first < have) out.set(this.ring.subarray(0, have - first), first);
    return out;
  }

  private writeRing(samples: Float32Array): void {
    let n = samples.length;
    let src = 0;
    while (n > 0) {
      const room = this.ring.length - this.ringWriteIdx;
      const take = Math.min(room, n);
      this.ring.set(samples.subarray(src, src + take), this.ringWriteIdx);
      this.ringWriteIdx = (this.ringWriteIdx + take) % this.ring.length;
      this.ringFilled += take;
      src += take;
      n -= take;
    }
  }

  /**
   * Produce a contiguous Float32Array from the ring covering pre-roll +
   * speech only — NO trailing silence. The endpointer fires after several
   * hundred ms of confirmed silence, so the live ring tail at handleEnded
   * time is silence; anchoring the slice at the live tail (the previous
   * implementation did) gave Whisper a buffer that was mostly silence,
   * which is exactly what triggers the "Thank you" / "Thanks for
   * watching" hallucinations the model loves so much.
   *
   * Anchoring at `ringFilledAtEnd - trailingSilenceSamples` gives us the
   * actual end-of-speech in absolute sample coordinates; we then walk
   * backwards `utteranceMs + PRE_ROLL_MS` to get the start.
   */
  private sliceUtteranceWithPreroll(
    utteranceMs: number,
    trailingSilenceMs: number,
    ringFilledAtEnd: number,
  ): Float32Array | null {
    const preRollSamples = Math.round((PRE_ROLL_MS / 1000) * SAMPLE_RATE);
    const utteranceSamples = Math.round((utteranceMs / 1000) * SAMPLE_RATE);
    const trailingSilenceSamples = Math.max(
      0, Math.round((trailingSilenceMs / 1000) * SAMPLE_RATE),
    );

    // Anchor: end of speech in absolute coords (samples-ever-written).
    // Clamp to 0 in case something upstream gave us nonsense.
    const speechEndAbs = Math.max(0, ringFilledAtEnd - trailingSilenceSamples);
    const speechStartAbs = Math.max(0, speechEndAbs - utteranceSamples);
    const preRollStartAbs = Math.max(0, speechStartAbs - preRollSamples);

    // Don't read past what the ring still holds — only the most recent
    // `ring.length` samples are available.
    const oldestAvailableAbs = Math.max(0, this.ringFilled - this.ring.length);
    const sliceStartAbs = Math.max(preRollStartAbs, oldestAvailableAbs);
    const sliceEndAbs = Math.min(speechEndAbs, this.ringFilled);

    const want = sliceEndAbs - sliceStartAbs;
    if (want < SAMPLE_RATE * 0.1) return null;

    const startIdx = ((sliceStartAbs % this.ring.length) + this.ring.length) % this.ring.length;
    const out = new Float32Array(want);
    if (startIdx + want <= this.ring.length) {
      out.set(this.ring.subarray(startIdx, startIdx + want));
    } else {
      const first = this.ring.length - startIdx;
      out.set(this.ring.subarray(startIdx, this.ring.length), 0);
      out.set(this.ring.subarray(0, want - first), first);
    }
    return out;
  }

  // -------------------------------------------------------------------
  //  Cleanup
  // -------------------------------------------------------------------
  private async cleanup(): Promise<void> {
    try {
      this.node?.disconnect();
      this.node = null;
      this.mediaStream?.getTracks().forEach(t => t.stop());
      this.mediaStream = null;
      if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close();
      this.ctx = null;
    } catch (err) {
      console.warn('[voice] cleanup err:', err);
    }
  }
}

// Trivial wrapper so the worklet message handler is a hot-swappable closure.
class Worklet {
  handleFrame: (samples: Float32Array) => Promise<void> = async () => {};
}
