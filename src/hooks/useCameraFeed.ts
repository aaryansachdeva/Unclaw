// Video call mode: the user's webcam, owned by the renderer.
//
// One MediaStream (video only, the mic stays with the voice stack), a
// detached <video> element that decodes it, and captureFrame() which paints
// the current frame to a canvas and returns it in the same shape the image
// attachment path uses ({ base64 PNG, width, height }). App.tsx attaches one
// frame per turn while the mode is on; the self-view component renders the
// same element for the picture-in-picture.
//
// Frames are downscaled to FRAME_MAX_EDGE before encoding. The attachment
// path sends full-resolution PNGs, fine for a deliberate screenshot, wrong
// for something that rides along with every spoken sentence: a 1280x720
// PNG is ~1.5 MB and the vision models downscale it anyway.

import { useCallback, useEffect, useRef, useState } from 'react';

export interface CameraFrame {
  base64: string;
  width: number;
  height: number;
}

const FRAME_MAX_EDGE = 640;

/** Why a start failed, so the caller can choose the right thing to say.
 *  'permission' the OS or the browser refused; 'no-frames' a camera opened
 *  but never sent a picture; 'missing' there is no camera. */
export type CameraFailure = 'permission' | 'no-frames' | 'missing' | 'other';

export interface CameraFeed {
  /** True while the stream is live. */
  active: boolean;
  /** Set when start() failed; cleared on the next successful start. */
  error: string | null;
  /** What kind of failure `error` describes. */
  errorKind: CameraFailure | null;
  /** The decoding <video>; mount it in a self-view via videoRef. */
  videoRef: React.RefObject<HTMLVideoElement | null>;
  start: () => Promise<boolean>;
  stop: () => void;
  /** Current frame as a downscaled base64 PNG, or null when not live. */
  captureFrame: () => Promise<CameraFrame | null>;
}

/** Whether a stream actually produces a picture, within `ms`. A camera can
 *  open, report its full resolution, and never deliver a frame.
 *
 *  Three seconds is generous on purpose: a working camera settles in about a
 *  tenth of that, but a Continuity camera waking a phone can take a couple,
 *  and refusing one of those would be a worse bug than the one this fixes. */
function deliversFrames(stream: MediaStream, ms = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = document.createElement('video');
    probe.muted = true;
    probe.playsInline = true;
    probe.srcObject = stream;
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      probe.onloadedmetadata = null;
      probe.srcObject = null;
      window.clearTimeout(timer);
      resolve(ok);
    };
    const timer = window.setTimeout(() => finish(false), ms);
    probe.onloadedmetadata = () => finish(probe.videoWidth > 0);
    void probe.play().catch(() => { /* muted autoplay; metadata still fires */ });
  });
}

/** Labels that advertise a virtual camera rather than a lens. */
const VIRTUAL_CAMERA = /virtual|obs\b|elgato|ndi|camo|loopback|snap camera|screen/i;

export function useCameraFeed(): CameraFeed {
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<CameraFailure | null>(null);

  const stop = useCallback(() => {
    const s = streamRef.current;
    streamRef.current = null;
    if (s) for (const t of s.getTracks()) t.stop();
    const v = videoRef.current;
    if (v) v.srcObject = null;
    setActive(false);
  }, []);

  const start = useCallback(async (): Promise<boolean> => {
    if (streamRef.current) return true;
    try {
      const shape = {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30, max: 30 },
      };
      let stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', ...shape },
      });
      // Chromium hands back the FIRST video input, and on a Mac with OBS or
      // an Elgato installed that is a virtual device with nothing behind it:
      // the self view is a black rectangle and the model is sent black
      // frames. Swap to a real lens if we landed on one of those.
      //
      // It has to happen AFTER the first stream, not before. Device labels
      // are withheld until a camera has been granted at least once, so on a
      // fresh load enumerateDevices returns a list with nothing to tell the
      // cameras apart by, and picking early always picks the default.
      const first = stream.getVideoTracks()[0];
      if (first && VIRTUAL_CAMERA.test(first.label)) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const real = devices.find(
            (d) => d.kind === 'videoinput' && d.label && !VIRTUAL_CAMERA.test(d.label),
          );
          if (real) {
            const better = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: { deviceId: { exact: real.deviceId }, ...shape },
            });
            // Opening a camera is not the same as getting a picture out of
            // it. A device held by another app, or a Continuity camera whose
            // phone is asleep, hands back a live track that reports its full
            // resolution and then never delivers a frame. Only take the swap
            // if a frame actually arrives; otherwise keep what we had.
            if (await deliversFrames(better)) {
              for (const t of stream.getTracks()) t.stop();
              stream = better;
            } else {
              for (const t of better.getTracks()) t.stop();
            }
          }
        } catch {
          // Gone, or in use by something else: keep what we already have.
        }
      }
      // A camera that opens but sends nothing is worse than one that refuses:
      // the self view is a black box and every frame handed to the model is
      // black too. Say so instead of pretending the call started.
      if (!(await deliversFrames(stream))) {
        for (const t of stream.getTracks()) t.stop();
        setError('The camera opened but is not sending a picture. Another app may be using it.');
        setErrorKind('no-frames');
        setActive(false);
        return false;
      }
      streamRef.current = stream;
      const v = videoRef.current;
      if (v) {
        v.srcObject = stream;
        v.muted = true;
        v.playsInline = true;
        try { await v.play(); } catch { /* autoplay policy; frames still decode */ }
      }
      // The camera can be unplugged or taken by another app mid-call.
      for (const t of stream.getVideoTracks()) {
        t.onended = () => { if (streamRef.current === stream) stop(); };
      }
      setError(null);
      setErrorKind(null);
      setActive(true);
      return true;
    } catch (err) {
      const name = (err as { name?: string })?.name ?? '';
      setError(
        name === 'NotAllowedError'
          ? 'Camera access is off, so she can’t see you.'
          : name === 'NotFoundError'
            ? 'No camera found on this Mac.'
            : 'The camera could not be started.',
      );
      setErrorKind(
        name === 'NotAllowedError' ? 'permission' : name === 'NotFoundError' ? 'missing' : 'other',
      );
      setActive(false);
      return false;
    }
  }, [stop]);

  // Late-mounted self-view: attach the live stream when the element appears.
  useEffect(() => {
    const v = videoRef.current;
    if (v && streamRef.current && v.srcObject !== streamRef.current) {
      v.srcObject = streamRef.current;
      v.muted = true;
      void v.play().catch(() => {});
    }
  });

  const captureFrame = useCallback(async (): Promise<CameraFrame | null> => {
    const v = videoRef.current;
    const stream = streamRef.current;
    if (!v || !stream || v.videoWidth === 0 || v.videoHeight === 0) return null;
    const scale = Math.min(1, FRAME_MAX_EDGE / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.round(v.videoWidth * scale);
    const h = Math.round(v.videoHeight * scale);
    let canvas = canvasRef.current;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvasRef.current = canvas;
    }
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(v, 0, 0, w, h);
    // PNG, not JPEG: soul labels every image `image/png` on the wire and
    // Anthropic rejects a media type that does not match the bytes.
    const base64 = canvas.toDataURL('image/png').split(',')[1] ?? '';
    if (!base64) return null;
    return { base64, width: w, height: h };
  }, []);

  useEffect(() => stop, [stop]);

  return { active, error, errorKind, videoRef, start, stop, captureFrame };
}
