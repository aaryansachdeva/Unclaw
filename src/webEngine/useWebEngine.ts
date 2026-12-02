// Web renderer mode: the same return shape as hooks/usePixelStreaming.ts, but the engine runs in this page
// (src/webEngine/ueRuntime.ts) instead of streaming from an Unreal process. `pixelStreaming` is a small stand-in
// with the members of the Pixel Streaming SDK object the app uses: emitUIInteraction, response listeners,
// addEventListener and no-op stream controls. Ported from UnclawWeb app/web/usePixelStreaming.web.ts.
import { useCallback, useEffect, useRef, useState } from 'react';
import { emitUIInteraction, mountUE, ueReady } from './ueRuntime';
import { initSoulBase, refreshSoulToken, subscribeSoulPorts } from '../services/soulBase';
import { fetchApiKeys } from '../services/apiKeys';
import type { ConnectionState } from '../hooks/usePixelStreaming';

type ResponseCb = (raw: string) => void;

class WebPixelStreaming {
  private responseListeners = new Map<string, ResponseCb>();
  private eventListeners = new Map<string, Set<(e: unknown) => void>>();

  constructor() {
    window.addEventListener('ue-response', (ev) => {
      const raw = (ev as CustomEvent<string>).detail;
      for (const cb of [...this.responseListeners.values()]) {
        try { cb(raw); } catch (e) { console.error(e); }
      }
    });
  }

  emitUIInteraction(descriptor: unknown): boolean { emitUIInteraction(descriptor); return true; }
  emitCommand(_cmd: unknown): boolean { return true; }          // resolution: the page owns the canvas size
  emitConsoleCommand(_cmd: string): boolean { return true; }
  addResponseEventListener(name: string, cb: ResponseCb): void { this.responseListeners.set(name, cb); }
  removeResponseEventListener(name: string): void { this.responseListeners.delete(name); }
  addEventListener(type: string, cb: (e: unknown) => void): void {
    if (!this.eventListeners.has(type)) this.eventListeners.set(type, new Set());
    this.eventListeners.get(type)!.add(cb);
  }
  removeEventListener(type: string, cb: (e: unknown) => void): void { this.eventListeners.get(type)?.delete(cb); }
  dispatch(type: string): void { for (const cb of this.eventListeners.get(type) ?? []) cb({ type }); }
  reconnect(): void { /* in-page engine: nothing to reconnect */ }
  disconnect(): void { /* the engine lives as long as the page */ }
}

let shared: WebPixelStreaming | null = null;

/** Soul's real ports (not the legacy fallback) and a fresh token, which the engine bakes into its arguments. */
async function soulReady(): Promise<number> {
  for (;;) {
    const ports = await window.electronAPI?.soul?.getPorts?.().catch(() => null);
    if (ports?.http) { await initSoulBase(); await refreshSoulToken(); return ports.http; }
    await new Promise((r) => setTimeout(r, 500));
  }
}

export function useWebEngine(_opts: { signalingUrl: string; retryDelay?: number }) {
  const videoParentRef = useRef<HTMLDivElement | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const pendingAcksRef = useRef<Map<string, () => void>>(new Map());
  if (!shared) shared = new WebPixelStreaming();
  const ps = shared;

  useEffect(() => {
    if (!videoParentRef.current) return;
    const parent = videoParentRef.current;
    let cancelled = false;
    let bootPort = 0;
    void soulReady().then(async (port) => {
      // The user's graphics setting (Settings > Graphics) picks the engine's quality tier.
      const tier = await fetchApiKeys().then((p) => p.graphics_quality).catch(() => 'low');
      if (cancelled) return;
      bootPort = port;
      mountUE(parent, tier);
    });
    // The engine's soul URLs are fixed at boot. A respawned soul listens on new ports, so the page restarts.
    const unsubscribe = subscribeSoulPorts((p) => {
      if (bootPort && p.http !== bootPort) { console.log(`[ue] soul moved ${bootPort} -> ${p.http}: reloading`); location.reload(); }
    });
    ps.addResponseEventListener('unclaw-ack-router', (raw: string) => {
      let msg: { EventType?: unknown; status?: unknown };
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg.EventType !== 'string') return;
      const key = msg.status === 'received' ? msg.EventType
        : msg.EventType.endsWith('Success') ? msg.EventType.slice(0, -'Success'.length) : null;
      const resolver = key ? pendingAcksRef.current.get(key) : undefined;
      if (key && resolver) { pendingAcksRef.current.delete(key); resolver(); }
    });
    void ueReady.then(() => {
      if (cancelled) return;
      console.log('[ue] engine bridge ready: connected');
      setConnectionState('connected');
      ps.dispatch('webRtcConnected');
      ps.dispatch('playStream');
    });
    return () => { cancelled = true; unsubscribe(); ps.removeResponseEventListener('unclaw-ack-router'); };
  }, [ps]);

  const waitForAck = useCallback((eventType: string, timeoutMs = 1500): Promise<boolean> => {
    return new Promise((resolve) => {
      const t = window.setTimeout(() => { pendingAcksRef.current.delete(eventType); resolve(false); }, timeoutMs);
      pendingAcksRef.current.set(eventType, () => { window.clearTimeout(t); resolve(true); });
    });
  }, []);

  return {
    videoParentRef,
    connectionState,
    // The app types this as the SDK's PixelStreaming; only the members above are used.
    pixelStreaming: (connectionState === 'connected' ? ps : null) as never,
    waitForAck,
  };
}
