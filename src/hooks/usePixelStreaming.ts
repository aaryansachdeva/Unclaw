import { useEffect, useRef, useState, useCallback } from 'react';
import {
  Config,
  PixelStreaming,
  Logger,
  LogLevel,
} from '@epicgames-ps/lib-pixelstreamingfrontend-ue5.6';
// Web renderer mode (UNCLAW_RENDERER=web): the engine runs in this page instead, see the export at the end.
import { useWebEngine } from '../webEngine/useWebEngine';

// Silence the PS lib's verbose info/debug noise. Warnings + errors only.
// Done at module load (not inside the hook) so it applies before the first
// PixelStreaming instance is constructed and survives hook remounts.
Logger.InitLogging(LogLevel.Warning, true);

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'failed';

interface UsePixelStreamingOptions {
  signalingUrl: string;
  /** Delay between reconnect attempts in ms */
  retryDelay?: number;
}

interface UsePixelStreamingReturn {
  videoParentRef: React.RefObject<HTMLDivElement | null>;
  connectionState: ConnectionState;
  pixelStreaming: PixelStreaming | null;
  /**
   * Arm a waiter for UE's `{EventType, status: "received"}` echo without
   * sending anything. Resolves true when the ack lands, false on timeout
   * (default 1500 ms). The dressing chain fires its descriptors over the
   * ordered data channel and probes liveness with ONE of these per run
   * instead of blocking on an ack per descriptor (un-acked EventTypes used
   * to burn a full timeout each, stacking seconds of visible delay).
   */
  waitForAck: (eventType: string, timeoutMs?: number) => Promise<boolean>;
}

function useNativePixelStreaming({
  signalingUrl,
  retryDelay = 3000,
}: UsePixelStreamingOptions): UsePixelStreamingReturn {
  const videoParentRef = useRef<HTMLDivElement | null>(null);
  const psRef = useRef<PixelStreaming | null>(null);
  const hadConnectedRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');

  // Per-EventType promise resolvers waiting on a `status: "received"`
  // response from UE. Set when waitForAck arms a waiter, cleared by
  // the response listener below when the matching EventType arrives.
  // Map (not object) so we can iterate cleanly on cleanup.
  const pendingAcksRef = useRef<Map<string, (err?: Error) => void>>(new Map());

  useEffect(() => {
    if (!videoParentRef.current) return;

    const config = new Config({
      initialSettings: {
        AutoPlayVideo: true,
        AutoConnect: true,
        StartVideoMuted: false,
        HoveringMouse: true,
        WaitForStreamer: true,
        // MatchViewportRes is OFF (2026-08-27): with it on, the SDK's
        // VideoPlayer fires its stock callback (CSS pixels, no dpr, no
        // alignment) on its own resize events. We drive resolution entirely
        // ourselves below (ResizeObserver + 3s reconciler through
        // applyTargetResolution), and the stock path kept escaping the
        // override after reconnects, feeding UE unaligned sizes (695x750 in
        // the 2026-08-27 log) that alternated with ours, one render-target
        // + encoder rebuild per flip.
        MatchViewportRes: false,
        // PS 5.6 SDK defaults to UE-as-offerer (legacy Epic plugin behavior).
        // Our PixelStreaming2NativeMac plugin (1.0.8+) is browser-as-offerer —
        // UE awaits the browser's offer in OnRemoteOffer and answers via AddTrack.
        // Without this flag, both sides wait silently after `subscribe` and the
        // stream never starts. Symptom: WS connects + subscribe sent, then only
        // pings forever; UE creates the peer + video track but never gets an
        // SDP offer. Hit in 1.0.8 first-Mac-ship test.
        BrowserSendOffer: true,
        ss: signalingUrl,
      },
    });

    const ps = new PixelStreaming(config, {
      videoElementParent: videoParentRef.current,
    });

    psRef.current = ps;

    // Listen for UE → browser response messages. The SDK fires this
    // for EVERY response, regardless of "name" — that's just a handle
    // for removal. We parse the message as JSON; if it has the shape
    // `{EventType, status: "received"}` it's an ack a waitForAck waiter
    // call and we resolve the matching pending promise. Late acks
    // (after a timeout) are silently discarded.
    ps.addResponseEventListener('unclaw-ack-router', (raw: string) => {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); }
      catch { return; }  // non-JSON UE response — ignore
      if (!parsed || typeof parsed !== 'object') return;
      const msg = parsed as { EventType?: unknown; status?: unknown };
      if (typeof msg.EventType !== 'string') return;
      // UE acks a completed function in one of two conventions:
      //   1. {EventType:"<sent>", status:"received"}  (clothing/init/color)
      //   2. {EventType:"<sent>Success"}              (bg/light/blends/strands/
      //      camera/animations) — strip the suffix to recover the key the
      //      waiter was armed under.
      // Normalise both to the sent EventType so a waitForAck on the descriptor
      // we emitted resolves regardless of which convention UE used.
      let key: string | null = null;
      if (msg.status === 'received') {
        key = msg.EventType;
      } else if (msg.EventType.endsWith('Success')) {
        key = msg.EventType.slice(0, -'Success'.length);
      }
      if (!key) return;
      const resolver = pendingAcksRef.current.get(key);
      if (resolver) {
        pendingAcksRef.current.delete(key);
        resolver();
      }
    });

    // Honest state (2026-09-15): the hook only ever reported 'connecting' or
    // 'connected', so a UE that died mid-session showed a frozen frame with
    // no banner. After a first successful connect, a drop reports
    // 'disconnected' (the banner) and stays there through the retries; a
    // long run of failed retries reports 'failed' and slows the cadence.
    let retries = 0;
    const scheduleRetry = () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retries += 1;
      if (retries === 20) setConnectionState('failed');
      const delay = retries > 20 ? Math.max(retryDelay, 10_000) : retryDelay;
      retryTimerRef.current = setTimeout(() => {
        if (psRef.current) {
          if (!hadConnectedRef.current) setConnectionState('connecting');
          psRef.current.reconnect();
        }
      }, delay);
    };
    const onDropped = () => {
      setConnectionState(hadConnectedRef.current ? (retries >= 20 ? 'failed' : 'disconnected') : 'connecting');
      scheduleRetry();
    };

    // Force MatchViewportRes — the SDK's auto-trigger from the
    // `MatchViewportRes: true` setting is unreliable on Electron/Mac
    // paint timing (the video element may not have its final device-
    // pixel size when the SDK first fires the sync). Manually re-fire
    // at `webRtcConnected` and `playStream` (×3, layered) to cover the
    // layout-settle window. Mirrors the proven PC reference pattern in
    // ProjectGraceTests/PS_Next_Claude. Drop the manual fires once the
    // auto-trigger proves reliable across Mac/Electron paint timing.
    // Render at PHYSICAL device pixels, not CSS pixels. The SDK's
    // updateVideoStreamSize() feeds the video element's *logical* size
    // (clientWidth/clientHeight) into onMatchViewportResolutionCallback, so on
    // a Retina display UE renders at half the pane's real pixel count and the
    // browser upscales 2x — a soft avatar. Override the callback to scale by
    // devicePixelRatio (capped + rounded to even dims for H264 4:2:0) before
    // emitting the Resolution command. Wire format is identical to the SDK's
    // own path: emitCommand() -> streamMessageController 'Command' handler,
    // same as onMatchViewportResolutionCallback's default body.
    // Cap the longest rendered side. Everything downstream scales with pixel
    // area: UE's scene-texture chain, the capture/I420/NV12 conversions, and
    // the HW encoder. Uncapped Retina (dpr 2) testing measured ~6.5 GB resident
    // at launch and ~1 GB of realloc churn per window resize. 1600 (vs 1920)
    // trims ~30% more off every output-sized buffer in the whole pipeline;
    // memory > sharpness call made 2026-07-19.
    const MAX_RENDER_DIM = 1600;
    // Last dims actually sent to UE. Identical re-sends are skipped (layout
    // jitter + the layered connect-time fires produce duplicates); reset on
    // each webRtcConnected so a fresh session always gets one real send even
    // if a pre-connect attempt was dropped with the data channel closed.
    // Sentinel is -1, NOT 0. With {0,0} a not-yet-laid-out element (which
    // measures 0x0) is indistinguishable from "already sent this size", so the
    // dedupe below silently swallowed the send. The timed fires all land in the
    // first 3s and the ResizeObserver only reports SUBSEQUENT changes, so if the
    // window never resized afterwards UE stayed at its launch -ResX/-ResY
    // (720x1280) for the whole session and the browser upscaled ~1.6x — a soft
    // avatar with no error anywhere. Observed 2026-08-04.
    const lastSentRes = { w: -1, h: -1 };
    // Is the direct IOSurface path carrying the picture? When it is, Unreal's
    // frames go straight out as surfaces and the encoder sits idle, so the
    // <video> element stops updating and freezes at whatever size it last
    // decoded. That makes it useless as evidence of what UE is rendering,
    // which the closed-loop check below relies on. Tracked here rather than
    // threaded down as a prop so the hook stays self-contained.
    let directLive = false;
    // Who owns Unreal's render resolution right now.
    //
    // When the Chrome panel holds the stream lease, IT is the viewport that
    // matters, and it already drives resolution through the very same path we do: its
    // WebRTC data channel carries `Resolution.Width/Height` to UE's input
    // handler. So the desktop's job here is simply to stop sending, or the two
    // fight and UE rebuilds its render target on every flip (the exact
    // symptom seen 2026-08-11 when the SDK and our own driver disagreed).
    let leaseRemote = document.documentElement.dataset.unclawLease === 'remote';
    const applyDirectLive = (connected: boolean) => {
      // A fresh attach means a fresh Unreal (the XPC listener dies with the
      // process), which is back at its launch resolution however much we sent
      // the old one. Drop the dedupe so the next tick re-sends. This is the
      // direct-path stand-in for the <video>-intrinsic-size check below, which
      // cannot see anything while the encoder is idle.
      if (connected && !directLive) { lastSentRes.w = -1; lastSentRes.h = -1; }
      directLive = connected;
    };
    const offDirectStatus = window.electronAPI?.directSurface?.onStatus?.((s) => {
      applyDirectLive(s.connected);
    });
    // Second route via the preload's DOM mirror (see StreamView for why the
    // bridge callback alone is not trusted): a stuck-false directLive here
    // re-enables the <video>-intrinsic-size check against a frozen video and
    // brings back the r.SetRes-every-3s flood.
    const onDirectStatusEvent = () => {
      const v = document.documentElement.dataset.unclawDirectLive;
      if (v !== undefined) applyDirectLive(v === '1');
      const wasRemote = leaseRemote;
      leaseRemote = document.documentElement.dataset.unclawLease === 'remote';
      // Reclaiming: the viewer left UE at ITS resolution, so our dedupe is
      // stale by definition. Drop it so the next tick re-asserts the
      // desktop's size instead of deciding it already sent this.
      if (wasRemote && !leaseRemote) { lastSentRes.w = -1; lastSentRes.h = -1; }
    };
    onDirectStatusEvent();
    document.addEventListener('unclaw:direct-status', onDirectStatusEvent);
    // CSS size in, resolution out, sent only when it actually changed. Both
    // drivers below funnel through this so the cap, the quantize step and the
    // dedupe can never drift apart between the WebRTC and direct paths.
    const applyTargetResolution = (cssW: number, cssH: number) => {
      // Lease gate, read LIVE from the DOM at send time. The cached
      // `leaseRemote` flag has a race: on a renderer (re)connect the flag
      // can still be stale-false when webRtcConnected's 500ms nudge and the
      // playStream 1/2/3s nudges fire, so the desktop stomped the remote
      // viewer's resolution with its own (panel asked 832x1600, stream
      // flipped back to 1168x1536). The DOM mirror is announced on every load and
      // cannot be stale here.
      if (document.documentElement.dataset.unclawLease === 'remote') return;
      const dpr = window.devicePixelRatio || 1;
      let w = Math.round(cssW * dpr);
      let h = Math.round(cssH * dpr);
      const longest = Math.max(w, h);
      // Cap, then quantize the longest side DOWN to a 128px step (above
      // 1024). Every distinct resolution UE receives costs one realloc
      // cycle of the backbuffer + capture + encoder chain, so snapping to
      // steps makes most window resizes send nothing at all (the dedupe
      // below eats the repeat). Worst-case cost is a <=127px downscale the
      // video element upscales away, invisible at stream viewing sizes.
      // Below 1024 the buffers are small enough that native size is fine.
      let target = longest;
      if (longest > MAX_RENDER_DIM) {
        target = MAX_RENDER_DIM;
      } else if (longest >= 1024) {
        target = Math.floor(longest / 128) * 128;
      }
      if (target < longest) {
        const s = target / longest;
        w = Math.round(w * s);
        h = Math.round(h * s);
      }
      // Align DOWN to a multiple of 16, not 2.
      //
      // 4:2:0 chroma only needs even dimensions, but Unreal aligns the render
      // target to the encoder's 16px macroblock grid. Asking for 492 gets you
      // 480 back, and the closed-loop check below reads that 12px difference
      // as "the send was lost": it drops the dedupe, re-sends 492, gets 480,
      // and loops every 3 seconds forever. Each of those re-sends rebuilds the
      // backbuffer + capture + encoder chain (measured at ~1 GB of realloc
      // churn per resize), so this was quietly burning memory bandwidth for
      // the life of the session. Observed 2026-08-21 as a repeating
      // "stream is 480x1536 but target is 492x1536" warning.
      //
      // Quantising here means we only ever ask for sizes Unreal will honour
      // exactly, so the loop cannot start. Worst case is 15px of width the
      // video element scales away, invisible at stream viewing sizes.
      w -= w % 16;
      h -= h % 16;
      // Not laid out yet. Bail WITHOUT recording, so a later fire still gets
      // its chance — recording a bogus size here is what stranded UE at its
      // launch resolution.
      if (w < 64 || h < 64) return;
      if (w === lastSentRes.w && h === lastSentRes.h) return;
      lastSentRes.w = w;
      lastSentRes.h = h;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (ps as any).emitCommand({ 'Resolution.Width': w, 'Resolution.Height': h });
    };
    const dprOverrideCallback = (cssW: number, cssH: number) =>
      applyTargetResolution(cssW, cssH);
    const installDprResolutionOverride = (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vp: any,
    ) => {
      // Compare by function identity, not a marker flag. The SDK's
      // WebRtcPlayerController CONSTRUCTOR re-assigns the stock CSS-pixel
      // callback onto the (reused) videoPlayer, so after any reconnect() the
      // stock sender was back while the old __unclawDprOverride marker still
      // said "installed" and this function skipped re-installing. That is the
      // escape that let UE receive unaligned CSS-pixel resolutions.
      if (!vp || vp.onMatchViewportResolutionCallback === dprOverrideCallback) return;
      vp.onMatchViewportResolutionCallback = dprOverrideCallback;
    };
    const forceViewportResolutionUpdate = () => {
      // A remote viewer owns the viewport; stay out of its way.
      if (leaseRemote) return;
      try {
        // Install FIRST, in every mode. The SDK fires its own viewport-res sync
        // off MatchViewportRes, and its stock callback sends the element's CSS
        // size with no devicePixelRatio applied. Leaving that in place while we
        // also drive our own value means UE receives two different resolutions
        // in alternation (observed 2026-08-11: 1182x1536 from us, 600x780 from
        // the SDK, flapping), rebuilding its render target on every flip and
        // leaving the picture broken. The override makes every fire, whoever
        // starts it, go through applyTargetResolution.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const controller = (ps as any)._webRtcController;
        installDprResolutionOverride(controller?.videoPlayer);

        // Measure the element ourselves. updateVideoStreamSize() sizes from the
        // <video>, and with the direct path attached the encoder is idle so
        // that video never receives a frame, never plays and reports nothing —
        // leaving UE at its launch -ResX/-ResY for the entire session
        // (observed 2026-08-11: 720x1280 upscaled into a 1182x1536 window, a
        // visibly soft avatar). The element's own layout box is the honest
        // source in BOTH modes and needs no WebRTC at all; `visibility: hidden`
        // still lays out, so the rect is real while the video is hidden
        // underneath the native layer.
        //
        // Deliberately NOT gated on `directLive` any more (2026-08-19). It was,
        // and the exact 720x1280 strand came back: direct mode went default-on,
        // and any path where the directLive signal fails to reach this hook —
        // the bridge callback missing, the DOM mirror not yet stamped, a status
        // event landing before the listener attaches — silently fell through to
        // the SDK branch and measured the dead <video>, which reports 0 and
        // bails without ever sending. The layout box does not care which
        // transport is carrying pixels, so ask it first and keep the SDK call
        // only as the fallback for a not-yet-laid-out element.
        const el = videoParentRef.current;
        const r = el?.getBoundingClientRect();
        if (r && r.width >= 64 && r.height >= 64) {
          applyTargetResolution(r.width, r.height);
          return;
        }
        controller?.videoPlayer?.updateVideoStreamSize?.();
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[ps] viewport-resolution update failed:', err);
      }
    };

    // Decoder diagnostic. Chromium can silently fall back from VideoToolbox
    // to FFmpeg software decode (codec-profile mismatch, GPU process restart),
    // which costs ~200MB of CPU-side frame copies plus real CPU per frame.
    // Log the implementation so a regression is a visible console line.
    // HW names vary by Chromium version: "VideoToolboxVideoDecoder" (current),
    // "VDAVideoDecoder" / "ExternalDecoder" (older). Software is consistently
    // "FFmpegVideoDecoder" (or libvpx/dav1d for codecs we don't send). Match
    // the known-HW set, so an unrecognized new name warns instead of passing.
    const logDecoderImplementation = async () => {
      try {
        const pc: RTCPeerConnection | undefined =
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (ps as any)._webRtcController?.peerConnectionController?.peerConnection;
        if (!pc) {
          // eslint-disable-next-line no-console
          console.warn('[ps] video decoder: no peer connection yet');
          return;
        }
        let seen = false;
        const stats = await pc.getStats();
        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && report.kind === 'video') {
            seen = true;
            const r = report as {
              decoderImplementation?: string;
              framesDecoded?: number;
              totalDecodeTime?: number;
            };
            const avgMs = r.framesDecoded && r.totalDecodeTime
              ? (r.totalDecodeTime / r.framesDecoded) * 1000
              : undefined;
            const avgStr = avgMs !== undefined ? `, avg decode ${avgMs.toFixed(2)}ms/frame` : '';
            if (r.decoderImplementation === undefined) {
              // Chromium fingerprinting-gates decoderImplementation: it's only
              // exposed to pages granted media capture, which this renderer
              // never requests (the mic lives UE-side). NOT a software signal.
              // Verified 2026-07-19 that decode is hardware regardless: a
              // VTDecoderXPCService spawns alongside the app on connect
              // (out-of-process VideoToolbox). The avg decode time is the
              // permission-free heuristic: HW runs ~1-3ms/frame at our sizes,
              // software typically 5ms+.
              // eslint-disable-next-line no-console
              console.log(
                `[ps] video decoder: hidden by Chromium (no capture permission)${avgStr}` +
                ' — check for a VTDecoderXPCService process to confirm HW'
              );
              return;
            }
            const impl = r.decoderImplementation;
            const hw = /VideoToolbox|VDA|External|MediaCodec|hw/i.test(impl);
            // eslint-disable-next-line no-console
            console[hw ? 'log' : 'warn'](
              `[ps] video decoder: ${impl}${avgStr}${hw ? '' : ' (SOFTWARE decode: expect extra RAM + CPU)'}`
            );
          }
        });
        if (!seen) {
          // eslint-disable-next-line no-console
          console.warn('[ps] video decoder: no inbound video stats yet (stream not decoding?)');
        }
      } catch {
        // Diagnostic only, never let it interfere with the stream.
      }
    };

    // Dev-mode handles for DevTools: fire the viewport-res update when
    // diagnosing a layout-change miss, and query the decoder verdict on
    // demand (`await psDecoderCheck()`). Stripped in production builds by
    // Vite's dead-code elimination on import.meta.env.DEV.
    if (import.meta.env.DEV) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).forceViewportUpdate = forceViewportResolutionUpdate;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).psDecoderCheck = logDecoderImplementation;
      // Drive a UE console command from DevTools, e.g.
      //   psConsole('rhi.dumpresourcememory summary')
      //   psConsole('memreport -full')
      //   psConsole('stat streaming')
      // Output goes to UE's log, so a Development build is required (Shipping
      // compiles UE_LOG out). UE-side this is gated on
      // PixelStreaming2.Input.AllowConsoleCommands, which run_soul.sh turns on
      // for profiling. The point of driving it from here rather than -ExecCmds
      // is timing: -ExecCmds runs at startup with an empty scene, so its
      // numbers describe nothing. This fires whenever you call it, with the
      // character loaded and settled.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).psConsole = (cmd: string) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const p = ps as any;
        if (typeof p.emitConsoleCommand === 'function') {
          p.emitConsoleCommand(cmd);
        } else {
          p.emitCommand({ ConsoleCommand: cmd });
        }
        // eslint-disable-next-line no-console
        console.log('[ps] console command sent:', cmd, '(read the result in game.launchd.log)');
      };
      // Send any UI descriptor, e.g. the neck posture:
      //   psUI({ type: 'posture', neckYaw: 5, neckPitch: 0, neckRoll: 0, blend: 0.6 })   (degrees, clamped to 30)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).psUI = (descriptor: object) => ps.emitUIInteraction(descriptor);

    }

    // eslint-disable-next-line no-console
    // Receiver tuning, applied at every point a receiver can (re)appear.
    //
    // Latency: ask each video receiver to render frames as soon as decoded,
    // no jitter buffer. Default Chromium playout delay is 50-200ms (designed
    // to absorb network jitter); on loopback there's no jitter so the buffer
    // is pure latency. Reaching the underlying RTCPeerConnection requires
    // accessing private SDK state, hence the any-cast; the path is stable in
    // PS5.6 and verified in the lib.
    //
    // Mac dual-audio: UE plays its own audio out of the Mac speakers via
    // CoreAudio at the same time it sends the WebRTC audio track. Disable the
    // track at the receiver so the renderer is silent and Grace is only heard
    // once (from UE locally). track.enabled=false makes the WebRTC stack
    // render silence regardless of any video/audio element's .muted state.
    //
    // This used to run ONCE, inside webRtcConnected, and lost the race
    // whenever the audio track attached after that event (or a renegotiation
    // minted a new receiver): result, Grace heard twice, slightly offset. So
    // it now also runs at playStream, and a per-connection 'track' listener
    // silences any audio track the moment it arrives.
    const getPc = (): RTCPeerConnection | undefined =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (ps as any)._webRtcController?.peerConnectionController?.peerConnection;
    const tunedPcs = new WeakSet<RTCPeerConnection>();
    const tuneReceivers = (why: string): void => {
      try {
        const pc = getPc();
        if (!pc) return;
        let audioSilenced = 0;
        for (const recv of pc.getReceivers()) {
          if (recv.track?.kind === 'video') {
            // Bounded buffer target, the tuned middle (2026-08-23).
            // History: 0 pinned the buffer to ~20ms and rendered every
            // sender wobble as judder (the "1.1.7 felt smoother" saga);
            // fully adaptive converged at ~168ms because webrtc's
            // estimator also reacts to frame-SIZE variation, overshooting
            // 1.1.7's 127ms. With capture timestamps now stamped on the
            // render thread (UE 2026.0823.01), a bounded 80ms holds
            // smoothness at half the adaptive latency. Walk lower only
            // with the freeze counters watching.
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (recv as any).jitterBufferTarget = 80;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (recv as any).playoutDelayHint = 0.08;
          } else if (recv.track?.kind === 'audio') {
            recv.track.enabled = false;
            audioSilenced += 1;
          }
        }
        if (!tunedPcs.has(pc)) {
          tunedPcs.add(pc);
          pc.addEventListener('track', (ev: RTCTrackEvent) => {
            if (ev.track.kind === 'audio') {
              ev.track.enabled = false;
              // eslint-disable-next-line no-console
              console.log('[ps] late audio track silenced');
            }
          });
        }
        // eslint-disable-next-line no-console
        console.log(`[ps] receivers tuned (${why}): audio silenced x${audioSilenced}`);
      } catch (err) {
        // Don't break the connection if the SDK internals shifted;
        // the tuning is a nice-to-have, not load-bearing.
        // eslint-disable-next-line no-console
        console.warn('[usePixelStreaming] receiver tuning failed:', err);
      }
    };

    // Media guard. tuneReceivers sets things up at known lifecycle points,
    // but state can be re-asserted later (SDK unmute plumbing, a renegotiated
    // receiver, an element the SDK wires directly), so the invariants are
    // enforced once a second, LOGGING whenever a fighter is caught so the
    // culprit names itself. The invariants:
    //
    //  * AUDIO is always silent here. UE's local CoreAudio output is the
    //    desktop's single audible source; the stream's audio track exists for
    //    the Chrome side panel.
    //  * VIDEO follows the stream lease. While a remote viewer holds the
    //    lease the encoder is alive and this peer receives the same H.264
    //    stream, which used to keep a hidden <video> decoding and playing at
    //    full rate behind the frozen frame for the whole call. Disable the
    //    receiver track and pause the element while remote; restore both on
    //    reclaim (the WebRTC fallback must work again the moment the lease
    //    is local).
    let lastPlaybackQualityBucket = -1;
    // Sender-vs-receiver freeze triage: the same inbound-rtp counters the
    // Chrome panel logs, from THIS receiver, every 15s while the stream
    // video is live. If both receivers freeze in lockstep the stall is
    // sender-side; if only one does, it's that receiver's environment.
    let lastFreezeLog = 0;
    const logInboundStats = async () => {
      const now = Date.now();
      if (now - lastFreezeLog < 15000) return;
      lastFreezeLog = now;
      try {
        const pc = getPc();
        if (!pc) return;
        const report = await pc.getStats();
        report.forEach((s: any) => {
          if (s.type === 'inbound-rtp' && s.kind === 'video') {
            // eslint-disable-next-line no-console
            const jb = s.jitterBufferEmittedCount
              ? Math.round((s.jitterBufferDelay / s.jitterBufferEmittedCount) * 1000)
              : 0;
            console.log(`[ps] inbound: fps=${s.framesPerSecond ?? 0} `
              + `decoded=${s.framesDecoded} dropped=${s.framesDropped} `
              + `freezes=${s.freezeCount} (${Math.round((s.totalFreezesDuration ?? 0) * 1000)}ms) `
              + `jb=${jb}ms res=${s.frameWidth}x${s.frameHeight}`);
          }
        });
      } catch { /* diagnostic */ }
    };
    const mediaGuard = window.setInterval(() => {
      try {
        const leaseIsRemote = document.documentElement.dataset.unclawLease === 'remote';
        const pc = getPc();
        if (pc) {
          for (const recv of pc.getReceivers()) {
            if (recv.track?.kind === 'audio' && recv.track.enabled) {
              recv.track.enabled = false;
              // eslint-disable-next-line no-console
              console.warn('[ps] audio receiver track was re-enabled; silenced again');
            } else if (recv.track?.kind === 'video' && recv.track.enabled === leaseIsRemote) {
              recv.track.enabled = !leaseIsRemote;
              // eslint-disable-next-line no-console
              console.log(`[ps] video receiver ${leaseIsRemote ? 'disabled (remote lease)' : 're-enabled (lease reclaimed)'}`);
            }
          }
        }
        for (const el of Array.from(document.querySelectorAll<HTMLMediaElement>('video, audio'))) {
          const s = el.srcObject as MediaStream | null;
          if (!s) continue;
          // Smoothness ground truth, once a minute while the WebRTC video is
          // actually playing: how many frames the compositor RECEIVED vs
          // DROPPED. This is the receiver-side judder counter; UE-side drop
          // counters live in the encoder stats. Cheap (a struct read).
          if (el.tagName === 'VIDEO' && !el.paused && (el as HTMLVideoElement).videoWidth > 0) {
            void logInboundStats();
            const q = (el as HTMLVideoElement).getVideoPlaybackQuality?.();
            if (q && q.totalVideoFrames > 0) {
              const bucket = Math.floor(Date.now() / 60000);
              if (bucket !== lastPlaybackQualityBucket) {
                lastPlaybackQualityBucket = bucket;
                // eslint-disable-next-line no-console
                console.log(`[ps] playback quality: total=${q.totalVideoFrames} dropped=${q.droppedVideoFrames}`);
              }
            }
          }
          if (s.getAudioTracks().length > 0 && !el.muted) {
            el.muted = true;
            // eslint-disable-next-line no-console
            console.warn(`[ps] unmuted <${el.tagName.toLowerCase()}> carrying stream audio; muted it`);
          }
          if (el.tagName === 'VIDEO' && s.getVideoTracks().length > 0) {
            if (leaseIsRemote && !el.paused) {
              el.pause();
              // eslint-disable-next-line no-console
              console.log('[ps] stream video paused for remote lease');
            } else if (!leaseIsRemote && el.paused) {
              void el.play().catch(() => { /* no frames yet is fine */ });
            }
          }
        }
      } catch { /* enforcement only; never break the stream */ }
    }, 1000);

    ps.addEventListener('webRtcConnecting', () => { console.log('[ps] webRtcConnecting'); setConnectionState('connecting'); });
    ps.addEventListener('webRtcConnected', () => {
      // eslint-disable-next-line no-console
      console.log('[ps] webRtcConnected');
      hadConnectedRef.current = true;
      retries = 0;
      setConnectionState('connected');
      // New session: forget the dedupe state so the first resolution send of
      // this connection always goes out on the wire. MUST be -1, not 0 — UE
      // reboots at its launch -ResX/-ResY, so if this connection is a
      // reconnect after a UE restart we have to re-send even the size we
      // already sent last time, and 0 would alias with an unlaid-out element.
      lastSentRes.w = -1;
      lastSentRes.h = -1;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      // First manual viewport-res nudge ~500 ms after RTC connect (PC
      // reference timing). Stream may not be playing yet so this is just
      // priming the pipe; the `playStream` triple-fire below carries the
      // real load.
      setTimeout(forceViewportResolutionUpdate, 500);
      tuneReceivers('connected');
    });
    // Triple-fire viewport-res on stream start. Each one re-runs the
    // SDK's videoPlayer.updateVideoStreamSize() which sends a Resize
    // descriptor to UE with the current device-pixel size of the
    // <video> element. Layered timing covers the window where the
    // Electron layout is still settling (image first paint, container
    // reflow, etc.). PC reference uses the same 1/2/3-second pattern.
    ps.addEventListener('playStream', () => {
      tuneReceivers('playStream');
      setTimeout(forceViewportResolutionUpdate, 1000);
      setTimeout(forceViewportResolutionUpdate, 2000);
      setTimeout(forceViewportResolutionUpdate, 3000);
      // (No backstop here — the permanent reconciler below owns that job.)
      // One-time decoder diagnostic ~4s after stream start (stats need a few
      // decoded frames before decoderImplementation populates). See
      // logDecoderImplementation for why this exists.
      setTimeout(() => void logDecoderImplementation(), 4000);
    });

    // Dynamic-resize: watch the video parent's pixel size and re-fire
    // updateVideoStreamSize on every Electron-window size change. Pairs
    // with the MacInputHandler::SetCommandHandler("Resolution.Width", ...)
    // C++ side that runs r.SetRes WxHw on receipt. Debounced 150 ms so a
    // drag-resize doesn't flood UE with per-frame r.SetRes calls.
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const ro = new ResizeObserver(() => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        forceViewportResolutionUpdate();
      }, 150);
    });
    ro.observe(videoParentRef.current);

    // Resolution reconciler — the guarantee that UE is ALWAYS rendering at the
    // size we actually display.
    //
    // Getting this wrong is invisible: no error, no warning, just a soft avatar
    // because UE stayed at its launch -ResX/-ResY and the browser upscaled. It
    // happened (2026-08-04, stranded at 720x1280 for a whole session), so this
    // no longer relies on catching a moment in time.
    //
    // Every event-driven trigger we have is a one-shot that can miss:
    //   * the 500ms/1s/2s/3s fires all land before a slow or occluded window
    //     has laid out, and then never run again;
    //   * ResizeObserver only reports SUBSEQUENT size changes, so a window that
    //     is never resized never recovers;
    //   * a UE restart silently reverts it to the launch resolution;
    //   * dragging the window to a display with a different devicePixelRatio
    //     changes the target with no resize event on our element.
    //
    // So instead of trying to enumerate the moments, we converge continuously.
    // This is a level-triggered check, not edge-triggered: recompute the target
    // and let the dedupe decide. When nothing changed it costs one multiply and
    // a comparison and sends NOTHING, so it is free in the steady state and
    // self-heals every failure mode above.
    //
    // CLOSED LOOP (2026-08-04, second occurrence): the dedupe compares against
    // what we SENT, but a send can be lost in the connect race (the Command
    // lands before UE's data channel / handler is ready) — after which every
    // future fire is swallowed and UE renders at launch resolution for the
    // whole session. The frontend state alone cannot detect that. The stream
    // itself can: the <video> element's intrinsic size IS the resolution UE is
    // actually rendering. If it disagrees with what we believe we set, the
    // belief is wrong — drop it so this same tick re-sends. Re-sending an
    // already-applied resolution is a no-op UE-side (r.SetRes with the current
    // value), so a transient mismatch while UE is mid-apply costs nothing, and
    // a genuinely lost send now recovers within one 3s tick instead of never.
    // One dedupe-wipe per DISTINCT disagreement. If UE cannot honour the
    // exact target (it clamps or aligns internally), the mismatch is
    // permanent, and wiping the dedupe every tick re-sent r.SetRes every 3
    // seconds for the life of the session (2026-08-27 log: identical
    // 832x1600 at 09:33:45/48/51). Remember the disagreement we already
    // re-sent for; fire again only when the picture actually changes, and
    // forget it as soon as sender and stream agree.
    let lastReconcileSig = '';
    const reconcile = window.setInterval(() => {
      // DIRECT PATH closed loop (2026-08-20). The dedupe below records what we
      // SENT before knowing it landed, and emitCommand is fire-and-forget. On
      // a COLD FIRST LAUNCH Unreal is still starting when the early sends go
      // out, so they are dropped, the dedupe is already primed, and every
      // later tick returns early — Unreal renders at its launch 720x1280 for
      // the whole session and the character looks zoomed in. A manual refresh
      // "fixed" it only because it reset this state.
      //
      // The WebRTC branch below self-heals from the <video> intrinsic size.
      // Direct mode has no such evidence in the SDK's element (idle encoder),
      // so the preload publishes the size of the frames it is actually drawing
      // as `data-unclaw-direct-size`. Disagreement means the send was lost:
      // drop the dedupe so this same tick re-sends.
      if (directLive && !leaseRemote) {
        const published = document.documentElement.dataset.unclawDirectSize;
        const [aw, ah] = (published ?? '').split('x').map((n) => parseInt(n, 10));
        if (aw > 0 && ah > 0 && lastSentRes.w > 0
            && (Math.abs(aw - lastSentRes.w) > 16 || Math.abs(ah - lastSentRes.h) > 16)) {
          const sig = `d:${aw}x${ah}->${lastSentRes.w}x${lastSentRes.h}`;
          if (sig !== lastReconcileSig) {
            lastReconcileSig = sig;
            // eslint-disable-next-line no-console
            console.warn(
              `[ps] direct frames are ${aw}x${ah} but target is `
              + `${lastSentRes.w}x${lastSentRes.h}: resolution send was lost, re-sending`,
            );
            lastSentRes.w = -1;
            lastSentRes.h = -1;
          }
        } else {
          lastReconcileSig = '';
        }
      }
      const video = videoParentRef.current?.querySelector('video');
      if (
        // Skipped while the direct path is live: the <video> is frozen at its
        // last decoded size (the encoder is idle), so it disagrees with the
        // target permanently. Left in, the mismatch below reads as "the send
        // was lost", wipes the dedupe and re-sends r.SetRes on EVERY tick —
        // a full backbuffer + capture + encoder realloc every 3 seconds for
        // the life of the session. Measured 2026-08-11 as a steady resident
        // climb with the direct path attached.
        !directLive
        && video && video.videoWidth > 0 && lastSentRes.w > 0
        && (Math.abs(video.videoWidth - lastSentRes.w) > 16
            || Math.abs(video.videoHeight - lastSentRes.h) > 16)
      ) {
        const sig = `v:${video.videoWidth}x${video.videoHeight}->${lastSentRes.w}x${lastSentRes.h}`;
        if (sig !== lastReconcileSig) {
          lastReconcileSig = sig;
          // eslint-disable-next-line no-console
          console.warn(
            `[ps] stream is ${video.videoWidth}x${video.videoHeight} but target is `
            + `${lastSentRes.w}x${lastSentRes.h}: resolution send was lost, re-sending`,
          );
          lastSentRes.w = -1;
          lastSentRes.h = -1;
        }
      } else if (!directLive) {
        lastReconcileSig = '';
      }
      forceViewportResolutionUpdate();
    }, 3000);
    ps.addEventListener('webRtcDisconnected', () => {
      // eslint-disable-next-line no-console
      console.log('[ps] webRtcDisconnected');
      onDropped();
    });
    ps.addEventListener('webRtcFailed', () => {
      // eslint-disable-next-line no-console
      console.log('[ps] webRtcFailed');
      onDropped();
    });

    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (resizeTimer) clearTimeout(resizeTimer);
      clearInterval(mediaGuard);
      clearInterval(reconcile);
      offDirectStatus?.();
      document.removeEventListener('unclaw:direct-status', onDirectStatusEvent);
      ro.disconnect();
      ps.removeResponseEventListener('unclaw-ack-router');
      // Reject any in-flight ack promises so callers don't hang forever
      // if the component unmounts mid-handshake.
      const pendings = pendingAcksRef.current;
      pendings.forEach(reject => reject(new Error('pixelStreaming unmounted')));
      pendings.clear();
      ps.disconnect();
      psRef.current = null;
    };
  }, [signalingUrl, retryDelay]);

  // Arm a waiter for UE's `{EventType, status:"received"}` echo WITHOUT
  // sending anything. The dressing chain pipelines its descriptors over the
  // ordered data channel and only needs ONE liveness signal per run, so the
  // old sendAndAwaitAck (send + block per descriptor) became waitForAck
  // (observe only). Resolves true on ack, false on timeout / supersede /
  // unmount; never rejects, callers treat false as "UE stayed silent".
  //
  // Registration must happen BEFORE the send it observes, or a same-tick ack
  // could race past an unarmed waiter.
  const waitForAck = useCallback<UsePixelStreamingReturn['waitForAck']>(
    (eventType, timeoutMs = 1500) => {
      if (!psRef.current) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        // A previous waiter for this EventType is superseded: the router
        // only routes the LATEST ack per type, and the epoch system already
        // guarantees only one dressing chain is live at a time.
        const existing = pendingAcksRef.current.get(eventType);
        if (existing) existing(new Error('superseded by newer waiter'));

        const timer = setTimeout(() => {
          if (pendingAcksRef.current.get(eventType) === wrappedResolve) {
            pendingAcksRef.current.delete(eventType);
            resolve(false);
          }
        }, timeoutMs);

        const wrappedResolve = (err?: Error) => {
          clearTimeout(timer);
          resolve(!err);
        };

        pendingAcksRef.current.set(eventType, wrappedResolve);
      });
    },
    []
  );

  // Stuck-button guard.
  //
  // The PixelStreaming SDK binds mousedown/mouseup on the video parent
  // only. If the button goes down on the stream and comes up ANYWHERE
  // else , pointer dragged out of the window, or macOS yanking key
  // status from our floating always-on-top window mid-gesture , the
  // matching MouseUp is never sent and UE is left believing the button
  // is still held. From then on camera drags misbehave (UE is already
  // "dragging" and every fresh press is a no-op) while wheel-zoom keeps
  // working, since zoom never consults button state.
  //
  // Fix: watch for the release we would otherwise miss and synthesize a
  // mouseup on the video so the SDK's own handler translates it into a
  // real MouseUp for UE. Cheap (three listeners, no per-frame work) and
  // self-correcting , a spurious extra mouseup is harmless because UE
  // treats it as releasing an already-released button.
  useEffect(() => {
    const parent = videoParentRef.current;
    if (!parent) return undefined;

    // Which button is currently held on the stream, or -1 for none. Tracking the
    // actual button matters: releasing button 0 for what was a right-drag would
    // leave UE still holding the right button, which is the very state this
    // guard exists to prevent.
    let downButton = -1;

    const target = (): HTMLElement => parent.querySelector('video') ?? parent;

    const release = (x?: number, y?: number) => {
      if (downButton < 0) return;
      const button = downButton;
      downButton = -1;
      const el = target();
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('mouseup', {
        bubbles: true,
        cancelable: true,
        button,
        // Clamp into the video so UE resolves a sane in-viewport coord.
        clientX: Math.min(Math.max(x ?? r.left + r.width / 2, r.left), r.right),
        clientY: Math.min(Math.max(y ?? r.top + r.height / 2, r.top), r.bottom),
      }));
    };

    const onDown = (e: MouseEvent) => { downButton = e.button; };
    const onUp = () => { downButton = -1; };
    // Button released outside the stream (or outside the window entirely).
    // Capture-phase, so it runs BEFORE the parent's own mouseup handler ,
    // hence the containment check: a release on the stream is the SDK's to
    // handle and only needs the flag cleared.
    const onWindowUp = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (t && parent.contains(t)) { downButton = -1; return; }
      release(e.clientX, e.clientY);
    };
    // Window lost focus mid-drag , no mouseup is coming at all.
    const onBlur = () => { release(); };

    parent.addEventListener('mousedown', onDown);
    parent.addEventListener('mouseup', onUp);
    window.addEventListener('mouseup', onWindowUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      parent.removeEventListener('mousedown', onDown);
      parent.removeEventListener('mouseup', onUp);
      window.removeEventListener('mouseup', onWindowUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [connectionState]);

  return {
    videoParentRef,
    connectionState,
    pixelStreaming: psRef.current,
    waitForAck,
  };
}

// Decided once per window (the preload's renderer flag never changes), so hook order is stable across renders.
export const usePixelStreaming: (opts: UsePixelStreamingOptions) => UsePixelStreamingReturn =
  window.electronAPI?.renderer === 'web' ? useWebEngine : useNativePixelStreaming;
