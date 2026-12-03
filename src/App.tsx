import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Check, AlertTriangle, Newspaper, Shirt } from 'lucide-react';
import { Titlebar } from './components/Titlebar';
import { StreamView } from './components/StreamView';
import { Greeting, GREETING_TOP } from './components/Greeting';
import { GlanceColumn } from './components/glance/GlanceColumn';
import { InputBar, type InputBarHandle } from './components/InputBar';
import { readArticle, type ArticleRead, type NewsArticle } from './services/news';
import { ChatPane, ChatPaneEdgeTab } from './components/ChatPane';
import { useChatSessions, chatMemoryKey } from './hooks/useChatSessions';
// Shared color/lighting constants live in CustomizationOverlay; the unified
// customization surface itself is CustomWardrobe (drives every character now).
import { ACCENT_COLORS, BG_COLORS, BG_GLOW_DEFAULT, LIGHT_INTENSITY_DEFAULT, CLOTHING_COLORS, hairPresetFor } from './components/CustomizationOverlay';
import { CustomWardrobe } from './components/CustomWardrobe';
import { IDENTITY_HOSTS } from './wardrobe/catalog';
import { CUSTOM_CHARACTERS_ENABLED } from './features';
import { CameraModeToggle } from './components/CameraModeToggle';
import { BarIconButton } from './components/BarIconButton';
import { SpokenTranscript } from './components/SpokenTranscript';
import { speakReply, speakChunk, finishStream, clearTranscript } from './transcript/spokenTranscript';
import { settleAfterCharacterReady, startSettleGC } from './webEngine/settleGC';
import { configurePresence, presenceOnState, presenceOnPause, presenceArmThinking, presenceReplyStarted, presenceBusyMs, presenceGreet, stripPresenceEcho, presenceInterrupted } from './voice/presence';
import { StreamEffects } from './components/StreamEffects';
import { dressCharacter, type DressScope } from './wardrobe/dressCharacter';
import { wardrobeDefaultsFor } from './wardrobe/catalog';
import { cameraCustomize, cameraCustomizeFace, cameraSetup, cameraPanelShift, cameraForMode, cameraDefaultFor, type CameraMode } from './wardrobe/camera';
import { resolveBlendAxes } from './wardrobe/camera';
import { hexToRgb01, round3 } from './components/ColorPickerPanel';
import { useEnvironment } from './hooks/useEnvironment';
import { SettingsPanel } from './components/SettingsPanel';
import { SoulBootScreen } from './components/SoulBootScreen';
import { SetupWizard } from './components/SetupWizard';
import { UpdateOverlay } from './components/UpdateOverlay';
import { DEFAULT_VIBE, readGlancePrefs, type GlancePrefs, type WardrobeSettings } from './services/userSettings';
import { listCustomWidgets, restoreCustomWidget, specForAccount, type CustomWidget } from './services/customWidgets';
import {
  initSoulBase,
  getSoulBaseUrl,
  getSignallingPlayerUrl,
  subscribeSoulPorts,
} from './services/soulBase';
import { usePixelStreaming } from './hooks/usePixelStreaming';
import { useVideoRectPublisher } from './hooks/useVideoRectPublisher';
import { useGazeCursorPublisher } from './hooks/useGazeCursorPublisher';
import { articleForModel, useChatMemory, type Turn } from './hooks/useChatMemory';
import { fetchCloudChat, pushCloudChat, gatherLocalChat, restoreLocalChat, deleteCloudChat, isChatDirty, markChatDirty, mergeChat } from './services/chatSync';
import { SheetKey } from './hooks/useSheet';
import { useVoiceAgent } from './voice/useVoiceAgent';
import { detectEcho, containmentRatio } from './voice/echoGuard';
import { useStreamingTranscriber } from './voice/useStreamingTranscriber';
import { LIVE_SPEECH_AVAILABLE, getLivePrefs, liveStart, liveStop, useLivePrefs, useLiveSpeechWarmer } from './voice/liveSpeech';
import { chatViaSoul, streamChatViaSoul, speakViaSoul, fireIdle, fetchCurrentBodyIdle, SoulBodyDirective, SoulChatAction, SoulChatChunk, SoulChatResult, announceReminderViaSoul } from './services/soulChat';
import { CharacterSetupPanel, displayNameFromExport } from './components/CharacterSetupPanel';
import { startPassthroughBridge } from './services/passthrough';
import { useReminderAlerts } from './hooks/useReminderAlerts';
import { useVisibleInterval } from './hooks/useVisibleInterval';
import { buildReminderTemplate } from './services/reminderTemplate';
import { usePassthroughPrefs } from './hooks/usePassthroughPrefs';
import { pollNextEscalation } from './services/escalation';
import { sendListeningEvent } from './services/listening';
import { listReminders, completeReminder, type Reminder } from './services/reminders';
import { agentPortrait } from './assets/agents';
import { expressFace } from './services/express';
import { getStocks } from './services/stocks';
import {
  deleteSettings,
  reconcileForAccount,
  firstName,
  type UserSettings,
} from './services/userSettings';
import {
  loadStoredToken,
  fetchCurrentUser,
  signOut,
  type AuthSession,
  type AuthUser,
} from './services/auth';
import { resetEverything } from './services/accountReset';
import { requestPush as requestSettingsPush, flush as flushSettingsPush, retryPending as retrySettingsPush, readPending as readPendingSettings, noteCloudVersionNumber, onSyncStatus } from './services/settingsSync';
import { fetchApiKeys } from './services/apiKeys';
import { fetchVisionCapability, type VisionCapability } from './services/visionCapability';
import { useCameraFeed } from './hooks/useCameraFeed';
import { VideoCallSelfView } from './components/VideoCallSelfView';
import { Wizard } from './components/Onboarding/Wizard';
import { voicesForInstance, characterFor } from './characters';
import { AGENTS, GENERIC_MALE_AGENT, UNIFIED_AGENT, type Agent } from './types';
import { useAgentStack, BASE_AGENT, BASE_INSTANCE_ID, type AgentInstance } from './hooks/useAgentStack';
import { AddCharacterPicker, type StoreEntry } from './components/AddCharacterPicker';
import { AddCustomOverlay } from './components/AddCustomOverlay';
import { CommunityOverlay } from './components/market/CommunityOverlay';
import { ShareSheet } from './components/market/ShareSheet';
import { canShare, captureCharacterThumb, downloadListingFiles, replaceListingThumb, type Listing } from './services/market';
import { cloneVoice, listCustomVoices } from './services/voices';
import { StreamLeaseOverlay } from './components/StreamLeaseOverlay';
import { ApprovalPrompt } from './components/ApprovalPrompt';
import { ClawsBalance } from './components/ClawsBalance';
import { fetchClaws, earnClaws, spendOnCharacter, CHARACTER_CLAW_COST } from './services/claws';
import {
  fetchEntitlements,
  createCheckout,
  fetchDownloadUrl,
  fetchVoiceUrls,
  BASE_CHARACTER_IDS,
  PAID_CHARACTER_IDS,
  STORE_PRICING,
  BUNDLE_SKU,
  BUNDLE_PRICE_USD,
} from './services/store';

/** Carousel sentinel: cycling onto this opens the Add picker over a blank
 *  stage (UE cleared via agentSwitch with an unknown id). */
const ADD_SLOT = '__add__';

/** Turn a raw chat/voice pipeline error into one short, on-brand line the
 *  end user can act on. The thrown message looks like
 *  `soul /chat 400: {"detail":"..."}`; we pull soul's detail out and map the
 *  common failures to a next move. End users never see devtools, so this is
 *  the only place they learn the request failed. */
function friendlyPipelineError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  let detail = raw;
  const brace = raw.match(/\{[\s\S]*\}/);
  if (brace) {
    try {
      const j = JSON.parse(brace[0]);
      if (j && typeof j.detail === 'string') detail = j.detail;
    } catch { /* keep raw */ }
  }
  const low = detail.toLowerCase();
  if (low.includes('llm_model is required') || low.includes('complete onboarding')) {
    return "No chat model is set. Open Settings and pick your chat model to start talking.";
  }
  if (/(401|403|unauthor|invalid.*key|authentication|api[ _-]?key)/.test(low)) {
    return "Couldn't reach the model. Check your API key in Settings.";
  }
  if (/(quota|insufficient_quota|429|rate.?limit|billing)/.test(low)) {
    return "The model provider rejected the request (quota or rate limit). Check your plan, then try again.";
  }
  if (/(timeout|timed out|502|503|504|econn|network|fetch failed|failed to fetch)/.test(low)) {
    return "Couldn't reach the model. Check your connection and try again.";
  }
  if (/(tts|voice|elevenlabs|kokoro|supertonic|11labs)/.test(low)) {
    return "Voice generation failed. Check your voice settings or key.";
  }
  return detail.length > 160 ? `${detail.slice(0, 157)}...` : detail;
}

/** localStorage flag set when the user clicked "Continue without an
 *  account" on the sign-in screen. Persists across launches so guests
 *  don't see the sign-in screen on every relaunch. Cleared on real
 *  sign-in or on account reset. */
const GUEST_MODE_KEY = 'unclaw.guestMode';
/** Which account id the machine's local state (soul profile + API keys + local
 *  chat history) currently belongs to. Used to scope local data to an account
 *  so a different login can't inherit it. null/absent = guest/fresh machine. */
const LOCAL_ACCOUNT_KEY = 'unclaw.localAccountId';

/** Wipe every per-instance chat-history blob (`unclaw.chat.<id>`) from
 *  localStorage. Called when the machine changes owning account so the prior
 *  account's conversations don't show under the new one. */
function clearLocalChatHistory(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      // `unclaw.chat.` covers every conversation's turns, `unclaw.chats.`
      // the per-character index of them.
      if (k && (k.startsWith('unclaw.chat.') || k.startsWith('unclaw.chats.'))) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

/** Base64-encode UTF-8 safely for transmission to UE. */
function toBase64(text: string): string {
  return btoa(unescape(encodeURIComponent(text)));
}

/** Names of soul tools that mutate the reminders store and should
 *  trigger a panel refresh after the chat round. */
function isReminderAction(name: string | undefined): boolean {
  return name === 'create_event_reminder'
    || name === 'update_reminder'
    || name === 'delete_reminder'
    || name === 'mark_reminder_complete';
}

/** Forward soul's body-director directives (idle rotation, conviction-
 *  gated talk loops, explicit body tokens) to the text2body AnimBP.
 *  Each directive already carries its UIInteraction field names
 *  (idleNum/talkNum+talkTime/actionNum/gestureNum). Fire-and-forget:
 *  the AnimBP owns its own exits (ShouldPlay* bools are consume-flags
 *  cleared on state entry; Action leaves via the automatic rule,
 *  Talking via the TalkingTime timer, gestures via montage consume).
 *  Only doIdle persists, which is the point of idle rotation. */
let idleRevertTimer: number | null = null;
let talkRevertTimer: number | null = null;

// Forced talk-exit. UE's own TalkingTime timer intermittently fails to leave the
// Talking state and loops the clip unbounded (until the next idle beat happens
// to break it, ~37s later). Rather than trust that exit, we OWN it: send a long
// talkTime so UE never self-exits early, then drive the return to idle ourselves
// after a randomized window. A doIdle is a hard state change UE can't ignore, so
// the gesture can never loop past our window. The randomized 2-5s reads as a
// natural "gesture for a bit, then settle" (Aryan's talk-body intent) and adds
// variety so it doesn't feel metronomic.
const TALK_HOLD_TIME_S = 10;       // talkTime we send; > TALK_REVERT_MAX so UE holds
const TALK_REVERT_MIN_MS = 2000;
const TALK_REVERT_MAX_MS = 5000;

/** Drop scheduled idle/talk reverts. Called on character switch / reset so a
 *  timer armed for the PREVIOUS character can't fire a doIdle onto the next one
 *  (the revert idle number was chosen for the body that scheduled it). */
function cancelScheduledIdleRevert(): void {
  if (idleRevertTimer !== null) {
    window.clearTimeout(idleRevertTimer);
    idleRevertTimer = null;
  }
  if (talkRevertTimer !== null) {
    window.clearTimeout(talkRevertTimer);
    talkRevertTimer = null;
  }
}

/** Force the body back to idle. Prefers soul's canonical current idle (which is
 *  the home loop right after a talk) and falls back to the default idle so the
 *  exit is guaranteed even if the fetch fails. */
function forceBodyIdle(ps: { emitUIInteraction: (descriptor: object) => void }): void {
  void fetchCurrentBodyIdle()
    .then((idle) => {
      if (idle && idle.length) dispatchBodyToUE(ps, idle);
      else ps.emitUIInteraction({ EventType: 'doIdle', idleNum: 0, Timestamp: new Date().toISOString() });
    })
    .catch(() => {
      ps.emitUIInteraction({ EventType: 'doIdle', idleNum: 0, Timestamp: new Date().toISOString() });
    });
}

function dispatchBodyToUE(
  ps: { emitUIInteraction: (descriptor: object) => void },
  body: SoulBodyDirective[] | undefined,
): void {
  if (!body?.length) return;
  for (const d of body) {
    const { event, clip, revertAfterS, revertIdleNum, ...fields } = d;
    // Any fresh directive supersedes a pending revert (idle pick or talk-exit),
    // so a stale timer can't fire a doIdle onto whatever's playing now.
    if (event === 'doIdle' && idleRevertTimer !== null) {
      window.clearTimeout(idleRevertTimer);
      idleRevertTimer = null;
    }
    if (talkRevertTimer !== null) {
      window.clearTimeout(talkRevertTimer);
      talkRevertTimer = null;
    }
    // Override talkTime so UE holds the Talking pose well past our revert window
    // (we own the exit, below). Every other field / event passes through as-is.
    const outFields = event === 'doTalking'
      ? { ...fields, talkTime: TALK_HOLD_TIME_S }
      : fields;
    ps.emitUIInteraction({
      EventType: event,
      ...outFields,
      Timestamp: new Date().toISOString(),
    });
    // Talking: drive our own return to idle after a randomized 2-5s so UE can
    // never loop the clip regardless of whether its TalkingTime exit fires.
    if (event === 'doTalking') {
      const delay = TALK_REVERT_MIN_MS + Math.random() * (TALK_REVERT_MAX_MS - TALK_REVERT_MIN_MS);
      talkRevertTimer = window.setTimeout(() => {
        talkRevertTimer = null;
        forceBodyIdle(ps);
      }, delay);
    }
    // Short idle VISITS carry a revert: after revertAfterS the body returns to
    // the home loop (idle is the one state UE never exits on its own).
    if (event === 'doIdle'
        && typeof revertAfterS === 'number' && revertAfterS > 0
        && typeof revertIdleNum === 'number') {
      idleRevertTimer = window.setTimeout(() => {
        idleRevertTimer = null;
        ps.emitUIInteraction({
          EventType: 'doIdle',
          idleNum: revertIdleNum,
          Timestamp: new Date().toISOString(),
        });
      }, revertAfterS * 1000);
    }
  }
}

/** Map a soul `action` payload to a UE descriptor and dispatch it. */
function dispatchActionToUE(
  ps: { emitUIInteraction: (descriptor: object) => void },
  action: SoulChatAction,
  speechText: string,
): void {
  const eventType =
    action.name === 'do_dance' ? 'doDance' :
    action.name === 'react_as_star_wars_fan' ? 'doSWIdle' :
    action.name;
  ps.emitUIInteraction({
    EventType: eventType,
    SendData: true,
    Response: toBase64(speechText),
    Timestamp: new Date().toISOString(),
  });
}

// Signalling player WS URL, resolved at usePixelStreaming mount time
// from the supervisor's live ports (soul picks via OS-assigned port
// 0). The hook below blocks on initSoulBase before constructing
// usePixelStreaming so this getter always returns the live port by
// the time it's called.
function signalingUrl(): string { return getSignallingPlayerUrl(); }

/** How wide the chat history pane should be for a window of `win` px, given
 *  whatever width the user last dragged it to.
 *
 *  Opening the pane widens the WINDOW rather than taking the space out of
 *  the stage, so this is a width the window has to find room for, not a
 *  share of what is already there: half the window, but never so wide that
 *  the lines stop being readable, and never so narrow that a timestamp and
 *  its message fight over the same row. Nothing here is clamped against the
 *  window, which is about to change; the stage's own floor is applied where
 *  the stage is laid out, for the case where the display could not give the
 *  window the room. */
const PANE_MIN = 280;
const PANE_MAX = 640;
function paneWidthFor(win: number, user: number | null): number {
  const want = user ?? Math.min(440, Math.max(320, win * 0.5));
  return Math.round(Math.min(PANE_MAX, Math.max(PANE_MIN, want)));
}

/**
 * Top-level gate: don't mount the main UI (and therefore the pixel-
 * streaming connection) until soul has booted. The Electron main
 * process spawns soul on app start and fires 'soul:ready' over IPC
 * once soul prints its READY banner. While we wait, SoulBootScreen
 * shows the live log stream so the user can see what's happening.
 *
 * If we mounted <usePixelStreaming> immediately, it would fight an
 * autoreconnect loop against soul's not-yet-listening signaling
 * server, flicker the connection state, and confuse the wardrobe
 * init handshake. Gating cleanly side-steps all of that.
 *
 * If electronAPI isn't present (e.g. someone opens the renderer in a
 * plain browser), we assume soul is reachable and bypass the gate
 * immediately, preserves the dev-portal use case.
 */
export function App() {
  // Setup gate (packaged-build first-run only). null = still checking;
  // the brief null render is preferable to a flash of SoulBootScreen
  // before realizing the wizard should run instead.
  const [setupComplete, setSetupComplete] = useState<boolean | null>(
    () => (typeof window === 'undefined' || !window.electronAPI?.setup) ? true : null,
  );

  useEffect(() => {
    if (setupComplete !== null) return;
    const api = window.electronAPI?.setup;
    if (!api) { setSetupComplete(true); return; }
    let cancelled = false;
    // Bounded retry. getStatus is a synchronous main-process snapshot so it
    // effectively never rejects, but if the IPC bridge isn't wired yet we
    // retry rather than guess. On give-up we default to FALSE (show the
    // wizard), NOT true: the wizard self-completes when setup is actually
    // done (its own getStatus reports isComplete and calls onComplete),
    // whereas assuming "complete" on a never-provisioned machine would
    // strand the user on the boot screen forever with no soul to wait on.
    const attempt = (retries: number) => {
      api.getStatus().then((snap) => {
        if (cancelled) return;
        setSetupComplete(snap?.isComplete ?? false);
      }).catch(() => {
        if (cancelled) return;
        if (retries > 0) setTimeout(() => attempt(retries - 1), 300);
        else setSetupComplete(false);
      });
    };
    attempt(3);
    return () => { cancelled = true; };
  }, [setupComplete]);

  // Focus reclamation for macOS floating-window quirk.
  //
  // Diagnosed via a console focus trace: a click on the streamed
  // <video> triggers `focus` → `mousedown` → `click` → `blur` ~33ms
  // after the click event completes. The blur is AppKit's documented
  // behavior for `NSFloatingWindowLevel` windows (Unclaw uses
  // `setAlwaysOnTop(true, 'floating')`): the floating window is
  // allowed to receive a click via `acceptFirstMouse: true`, but
  // key-window status is returned to the previously-active app once
  // the click delivery finishes, because floating windows are
  // designed as utility palettes, not primary surfaces.
  //
  // Two-listener defense:
  //   * mousedown (capture) records the timestamp, then asks the
  //     main process to focus us. This handles the FIRST click after
  //     focus loss.
  //   * blur catches AppKit's "return key status" yank a beat later;
  //     if it lands within 250ms of a recent mousedown AND we have
  //     not already retried for this click, we re-fire the focus
  //     IPC. One retry per click so we don't loop indefinitely if
  //     another app is legitimately holding focus.
  //
  // DRAG EXCEPTION (regression fix). The reclaim runs `app.focus({steal:
  // true})` + `moveTop()` in the main process, which is an AppKit app
  // activation. Doing that INSIDE a mousedown cancels the in-flight
  // native mouse-tracking session, so the following mousemove/mouseup
  // never reach the page. On ordinary chrome that is invisible (a click
  // is down+up in one spot), but on the PixelStreaming <video> it kills
  // camera drag outright: UE gets MouseDown, then nothing. Wheel-zoom
  // survives because it involves no mousedown, which is exactly the
  // "scroll works, drag doesn't" symptom.
  //
  // So: over the stream, defer the reclaim to mouseup. The click still
  // focuses us (one gesture later, imperceptible) and the drag is left
  // alone. `acceptFirstMouse: true` already delivers the click itself.
  useEffect(() => {
    let lastClickAt = 0;
    let retriedForClickAt = 0;
    let deferredReclaim = false;
    let buttonDown = false;

    /** Is this event inside the streamed video (i.e. a UE camera gesture)? */
    const overStream = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === 'VIDEO' || !!t.closest?.('video'));
    };

    const onMouseDown = (e: MouseEvent) => {
      lastClickAt = performance.now();
      retriedForClickAt = 0;
      buttonDown = true;
      deferredReclaim = false;
      if (document.hasFocus()) return;
      if (overStream(e)) { deferredReclaim = true; return; } // reclaim on mouseup
      window.electronAPI?.focusWindow?.();
    };

    const onMouseUp = () => {
      buttonDown = false;
      if (!deferredReclaim) return;
      deferredReclaim = false;
      if (document.hasFocus()) return;
      window.electronAPI?.focusWindow?.();
    };

    const onBlur = () => {
      // Never reassert mid-drag: that is the same activation-during-
      // tracking stall the mousedown path avoids.
      if (buttonDown) return;
      const sinceClick = performance.now() - lastClickAt;
      if (sinceClick > 250) return;
      if (retriedForClickAt === lastClickAt) return;
      retriedForClickAt = lastClickAt;
      // Defer one frame so AppKit completes its activation routine
      // before we reassert. Without the frame delay the OS can
      // simply re-yank inside the same event loop pass.
      requestAnimationFrame(() => {
        window.electronAPI?.focusWindow?.();
      });
    };

    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mouseup', onMouseUp, true);
    window.addEventListener('blur', onBlur, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('mouseup', onMouseUp, true);
      window.removeEventListener('blur', onBlur, true);
    };
  }, []);

  // Update gate (packaged-build, every-launch). Sits between setup and
  // soul-boot, checks the remote manifest, downloads + swaps any drifted
  // categories, then dismisses (or shows a restart prompt). Defaults to
  // true when the update IPC isn't available (dev, pre-update-API builds).
  const [updatesChecked, setUpdatesChecked] = useState<boolean>(
    () => typeof window === 'undefined' || !window.electronAPI?.update,
  );

  const [soulReady, setSoulReady] = useState(
    // Default to ready when running outside Electron, the renderer
    // in a browser dev session has no main-process soul supervisor
    // to wait on, and the user is presumably running `./run_soul.sh`
    // themselves.
    () => typeof window === 'undefined' || !window.electronAPI?.soul,
  );

  // Ports gate. After soulReady fires we still wait one tick for the
  // service-base cache to hydrate from the supervisor (its [ports]
  // IPC always lands BEFORE [ready], but renderer-side initSoulBase
  // hasn't been awaited yet). Without this, AppMain mounts and
  // signalingUrl() / getSoulBaseUrl() return the legacy fallback
  // ports, fine when the dynamic + legacy ports happen to collide,
  // a stream-dead-on-arrival otherwise.
  const [portsReady, setPortsReady] = useState(
    () => typeof window === 'undefined' || !window.electronAPI?.soul?.getPorts,
  );
  useEffect(() => {
    if (!soulReady || portsReady) return;
    let cancelled = false;
    void initSoulBase().finally(() => {
      if (!cancelled) setPortsReady(true);
    });
    return () => { cancelled = true; };
  }, [soulReady, portsReady]);

  if (setupComplete === null) {
    // Brief loading flash, IPC roundtrip is sub-50ms in practice.
    return null;
  }
  if (!setupComplete) {
    return <SetupWizard onComplete={() => setSetupComplete(true)} />;
  }
  if (!updatesChecked) {
    return <UpdateOverlay onComplete={() => setUpdatesChecked(true)} />;
  }
  if (!soulReady) {
    return <SoulBootScreen onReady={() => setSoulReady(true)} />;
  }
  if (!portsReady) {
    // Soul is up but our port cache hasn't hydrated yet, fall through
    // to the boot screen for the (typically sub-frame) hydration window
    // rather than mounting AppMain with stale fallback URLs.
    return <SoulBootScreen onReady={() => { /* already ready */ }} />;
  }

  return <AppMain />;
}

const BARGE_IN_ENABLED = window.electronAPI?.renderer === 'web';

/** Words that on their own mean "let me talk" when the user says them over her. */
const INTERRUPT_WORDS = new Set(['stop', 'wait', 'hold', 'hang', 'sorry', 'excuse', 'actually', 'no', 'hey', 'enough',
  'pause', 'quiet', 'listen', 'shush']);

function AppMain() {
  // Soul-respawn port-rehydration. The supervisor resets its internal
  // livePorts to null on `startSoul`, parses the fresh [ports] banner
  // from the new boot, and re-fires 'soul:ports'. The soulBase cache
  // would otherwise hold the dead session's ports until the user
  // reloads the renderer, so every fetch + the pixel-streaming
  // signalling WS would point at a port nothing is listening on.
  // subscribeSoulPorts updates the cache in place when the new banner
  // arrives. Doesn't tear down the pixel-streaming hook (the user-
  // visible reconnect is owned by usePixelStreaming + UE itself); just
  // keeps the cache fresh so service fetches resolve correctly.
  // The signalling WS URL drives usePixelStreaming's connection. Hold it in
  // state so a soul respawn on a DIFFERENT port re-renders AppMain with the new
  // URL, which re-runs the PS effect against the live port. Without this the URL
  // was frozen at first render and ps.reconnect() redialled the dead old port
  // forever after any respawn (dynamic ports change every boot).
  const [sigUrl, setSigUrl] = useState<string>(() => signalingUrl());
  useEffect(() => {
    return subscribeSoulPorts(() => {
      // A fresh [ports] banner landed (soul respawn). subscribeSoulPorts already
      // refreshed the soulBase cache; push the new signalling URL into state so
      // the pixel-streaming hook redials the LIVE port. Same string => React
      // bails the re-render, so an unchanged-port banner is a no-op.
      setSigUrl(signalingUrl());
    });
  }, []);

  const { videoParentRef, connectionState, pixelStreaming, waitForAck } = usePixelStreaming({
    signalingUrl: sigUrl,
  });

  // Publishes the streamed <video>'s screen geometry to UE so the
  // CursorGazeComponent can translate the host OS cursor into video-
  // relative coords.
  useVideoRectPublisher(pixelStreaming, videoParentRef);

  // Streams the OS cursor to UE so the character's eyes can follow the mouse
  // while it moves (and return to the camera when it stops). Works on Mac,
  // where UE can't see the cursor at all.
  useGazeCursorPublisher(pixelStreaming, videoParentRef);

  // Wardrobe descriptor emitter, narrow wrapper around the PS emit
  // so callers don't import PS types. Each payload is timestamped to
  // match the project's existing descriptor pattern. Declared up here
  // (right next to pixelStreaming) so any helper below, including
  // the connect/reset apply path, can reference it without TDZ.
  const emitWardrobeDescriptor = useCallback((payload: Record<string, unknown>) => {
    if (!pixelStreaming) {
      console.warn('[wardrobe] emit skipped, no pixelStreaming', payload);
      return;
    }
    console.log('[wardrobe] →', payload);
    pixelStreaming.emitUIInteraction({
      ...payload,
      Timestamp: new Date().toISOString(),
    });
  }, [pixelStreaming]);

  // The user's roster (persisted, starts as just Grace) + which slot of the
  // switcher carousel is selected. The carousel is [...stack, ADD_SLOT]; the
  // ADD_SLOT opens the picker over a blank stage. `selectedInstanceId` holds a
  // real roster instance id or ADD_SLOT.
  const { stack: agentStack, addInstance, removeInstance, renameInstance, setInstanceWardrobe, setInstanceIdentity, setInstanceVoice, setInstancePersona, setInstanceCommunity, resetStack, hydrateStack } = useAgentStack();
  const agentStackForDevRef = useRef<AgentInstance[]>([]);
  agentStackForDevRef.current = agentStack;
  // Global environment — backdrop + key light + post effect (persists across
  // agents, NOT per-instance). See src/hooks/useEnvironment.ts. Applied on every
  // switch + whenever it changes.
  const { environment, setEnvironment, resetEnvironment, hydrateEnvironment } = useEnvironment();
  // Passthrough speech prefs (talkativeness + mute). Device-local + mirrored
  // to soul so the external agent honors them. See usePassthroughPrefs.
  const { prefs: passthroughPrefs, setVerbosity: setPassthroughVerbosity, toggleMuted: togglePassthroughMuted } = usePassthroughPrefs();
  // Selected carousel slot: a roster instance id, or ADD_SLOT for the picker.
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>(BASE_INSTANCE_ID);
  // Read by the sign-in reconcile, which runs from an effect whose closure
  // predates any selection the user makes while it is in flight.
  const selectedInstanceIdRef = useRef(selectedInstanceId);
  selectedInstanceIdRef.current = selectedInstanceId;
  const [addPickerOpen, setAddPickerOpen] = useState(false);
  // Photo-capture flow (QR -> Unclaw Scan -> custom character), layered over
  // the picker. Deliberately NOT gated on isConnected: losing the stream
  // mid-capture must not tear down the session/QR.
  const [addCustomOpen, setAddCustomOpen] = useState(false);
  // Community: the browse/manage overlay, the Share sheet (with the portrait
  // taken just before it opened), and a pending offer to share a character
  // once it is on stage and nothing else is open.
  const [communityOpen, setCommunityOpen] = useState(false);
  const [shareFor, setShareFor] = useState<{ instanceId: string; thumb: Blob; voiceName?: string } | null>(null);
  // Something to do with a character once it is on stage and nothing else is
  // open: offer to share it, or take a new picture for its listing.
  const [stageTask, setStageTask] = useState<{ instanceId: string; kind: 'share' | 'retake'; listingId?: string } | null>(null);
  // How Community reopens after a stage task (which tab, and what to say).
  const [communityTab, setCommunityTab] = useState<'browse' | 'yours'>('browse');
  const [communityNotice, setCommunityNotice] = useState<string | null>(null);
  // Which instance Unreal last reported on stage (characterReady / reconcile).
  const [stageReadyFor, setStageReadyFor] = useState<string | null>(null);
  // A package sent from the Unreal exporter; `n` remounts the import screen so
  // a second send while it is open starts a fresh import.
  const [unrealHandoff, setUnrealHandoff] = useState<{ path: string; n: number } | null>(null);
  // Which instance the switcher returns to when the Add picker is cancelled.
  const addReturnRef = useRef<string>(BASE_INSTANCE_ID);
  // Characters UE reports as actually loaded (mount-aware), via the
  // `installedCharacters` response. null = not reported yet -> fall back to the
  // full catalog (keeps dev + older UE builds working).
  const [installedCharacterIds, setInstalledCharacterIds] = useState<string[] | null>(null);
  // Character ids whose pak is downloaded locally (the flat character-paks
  // staging dir). This is the authoritative "do we have the pak" signal for
  // paid characters — independent of UE's report, which is null until UE
  // answers and would otherwise make an un-downloaded character look ready.
  const [localInstalledIds, setLocalInstalledIds] = useState<string[]>([]);
  // Paid characters whose staged pak drifted from the manifest version (a newer
  // pak was cooked). Still usable from the old bytes, but provisioning
  // re-downloads them on launch so an older install picks up the new pak.
  const [staleInstalledIds, setStaleInstalledIds] = useState<string[]>([]);
  // Character store: which paid characters this account owns (from the store
  // Worker / Polar). null = not fetched yet. Base characters are always owned.
  const [ownedCharacterIds, setOwnedCharacterIds] = useState<string[] | null>(null);
  // Claws — the in-app currency (server-authoritative balance). null = not
  // fetched yet. New accounts seed to STARTING_CLAWS on first /claws touch.
  const [clawsBalance, setClawsBalance] = useState<number | null>(null);
  const clawsBalanceRef = useRef<number | null>(null);
  clawsBalanceRef.current = clawsBalance;
  // Transient "not enough claws" message shown when a spend can't cover the cost.
  const [clawsNotice, setClawsNotice] = useState<string | null>(null);
  // User-facing error from the chat / voice pipeline (bad key, missing model,
  // provider down). The raw error only ever hit devtools before, which end
  // users can't see; this surfaces it as a dismissible toast.
  const [pipelineError, setPipelineError] = useState<string | null>(null);
  // Per-character pak download progress (0..1) while a fetch is in flight.
  const [pakProgress, setPakProgress] = useState<Record<string, number>>({});
  const checkoutPollRef = useRef<number | null>(null);
  const [isSending, setIsSending] = useState(false);
  // Bumped after every chat round so the Reminders panel re-fetches.
  const [refreshKey, setRefreshKey] = useState(0);
  // Custom widgets the model built (soul owns the specs, services/
  // customWidgets): polled on a slow beat and after every chat round, so
  // a widget_create in the tool loop shows up as a draft within seconds.
  const [customWidgets, setCustomWidgets] = useState<CustomWidget[]>([]);
  const customRestoredRef = useRef(false);
  // True while a gpt-5.4-mini escalation is running in the background. UI
  // can show a small "thinking" pill; input stays unblocked so the user
  // can still type. NOTE v1 limitation: a new chat round won't cancel
  // the escalation, so the background task may still queue an answer
  // that arrives after a follow-up message. Acceptable for now.
  const [escalating, setEscalating] = useState(false);
  // Recent activity labels streamed from soul (e.g. "navigating",
  // "looking at the page", "checking memory"). Stacked above the dock:
  // the latest sits at the bottom in full opacity, the previous one
  // floats above at half opacity, anything older animates out upward.
  // Caps at 2 visible. Empty array = no escalation in flight.
  const [statusHistory, setStatusHistory] = useState<Array<{ id: number; text: string }>>([]);
  const statusIdRef = useRef(0);

  // Pending screenshot stack, base64 PNGs captured via the global
  // shortcut (Ctrl+Shift+G) or the trigger button. The user can stack
  // multiple captures by hitting the shortcut several times before
  // sending; all of them ride along with the next chat message so the
  // vision model can compare/correlate them. Each shot has a stable
  // id so the row can animate in/out cleanly with framer-motion.
  // Cleared as a unit on send, or one-at-a-time via × on each chip.
  const [attachedImages, setAttachedImages] = useState<Array<{
    id: number; base64: string; width: number; height: number;
  }>>([]);
  const screenshotIdRef = useRef(0);

  // Active chat model, kept fresh so the image-capability answer soul
  // gives for it (services/visionCapability) drives the input bar's
  // attach-image and video call buttons. Refreshed on mount, after the
  // onboarding wizard closes, and whenever the Settings panel saves
  // (its onSaved below): all three places apiKeys can mutate.
  const [activeLlmModel, setActiveLlmModel] = useState<string | null>(null);
  // Whether the agentic / escalation backend is enabled. When it is,
  // soul's image-attached fast-path routes any turn carrying images to
  // the vision-capable escalation model, so attachments are usable
  // even when the chat model itself is text-only.
  const [agenticEnabled, setAgenticEnabled] = useState(false);
  // Image support is asked of the selected model itself (through soul) the
  // moment it changes; nothing here knows which models can see. 'checking'
  // keeps the image features disabled until the answer lands.
  const [visionCap, setVisionCap] = useState<VisionCapability | 'checking'>('checking');
  const refreshActiveLlmModel = useCallback(async () => {
    try {
      const keys = await fetchApiKeys();
      setActiveLlmModel(keys.llm_model);
      setAgenticEnabled(!!keys.agentic_enabled);
      setVisionCap('checking');
      const cap = await fetchVisionCapability(keys.llm_model, keys.llm_api_key);
      setVisionCap(cap);
    } catch (err) {
      console.warn('[apiKeys] failed to read active llm_model', err);
      setVisionCap('unknown');
    }
  }, []);
  useEffect(() => {
    void refreshActiveLlmModel();
  }, [refreshActiveLlmModel]);
  // The + image-attach button shows when images can actually be used:
  // either the chat model is vision-capable, or agentic is on (soul's
  // escalation fast-path digests the images on a vision model).
  const canAttachImages = useMemo(
    () => visionCap === 'yes' || agenticEnabled,
    [visionCap, agenticEnabled],
  );
  // Why the image features are off, for the buttons' tooltips. They stay
  // visible either way; a hidden control cannot explain itself.
  const visionHint = useMemo(() => {
    if (visionCap === 'checking') return 'Checking whether your chat model can see images…';
    if (visionCap === 'unknown') return 'Could not verify image support for your chat model (check the key or connection)';
    if (visionCap === 'no') return 'Your chat model does not accept images';
    return null;
  }, [visionCap]);

  // Video call mode (2026-09-15): camera on, self-view bottom-right, and one
  // live frame attached to every turn so she sees the user as they talk.
  // Gated on the CHAT model seeing images (not agentic): a frame per turn on
  // a blind chat model would escalate every sentence to the agentic tier.
  // Session-only, never on at boot: a camera that lights up unasked is creepy.
  const camera = useCameraFeed();
  const [videoCall, setVideoCall] = useState(false);
  const videoCallRef = useRef(false);
  videoCallRef.current = videoCall && camera.active;
  const videoCallAvailable = visionCap === 'yes';
  const videoCallAvailableRef = useRef(videoCallAvailable);
  videoCallAvailableRef.current = videoCallAvailable;
  // A video call is a call: starting it also starts continuous listening, so
  // she hears you without a click. Remembered so ending the call only stops
  // the listening it started, never a voice mode you had on beforehand.
  const voiceStartedByVideoRef = useRef(false);
  // The camera stream dropping (unplugged, taken by another app) ends the call.
  useEffect(() => {
    if (videoCall && !camera.active) setVideoCall(false);
  }, [videoCall, camera.active]);

  // Single active widget panel, lifted up so opening one closes the
  // others. The dock and the sheet both subscribe to this state.
  const [activeWidget, setActiveWidget] = useState<SheetKey | null>(null);
  // Full-screen customization mode, orthogonal to the rail sheets.
  // The wardrobe rail icon flips this; everything else stays.
  const [customizationActive, setCustomizationActive] = useState(false);
  // Fresh photo-identity generation: agentId whose next characterReady should
  // land the user in the customization UI (name + style the new character).
  const customizeOnReadyRef = useRef<string | null>(null);
  // A MetaHuman just imported from Unreal: the name / personality / voice
  // setup card over the stage (CharacterSetupPanel), in place of the
  // customization UI a photo-built character opens.
  const [setupFor, setSetupFor] = useState<{ instanceId: string; name: string } | null>(null);
  const [setupTts, setSetupTts] = useState<string | null>(null);
  useEffect(() => {
    if (!setupFor) return;
    void fetchApiKeys().then((k) => setSetupTts(k.tts_provider)).catch(() => setSetupTts(null));
  }, [setupFor]);
  // Dev only: reopen the setup for any roster character without a new import
  // (the import itself goes through a native file dialog).
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const w = window as unknown as { __unclawDev?: Record<string, unknown> };
    w.__unclawDev = {
      ...(w.__unclawDev ?? {}),
      openCharacterSetup: (instanceId?: string) => {
        const list = agentStackForDevRef.current;
        const inst = list.find((i) => i.id === instanceId) ?? list.find((i) => i.identity?.groomsDir) ?? list[list.length - 1];
        if (inst) setSetupFor({ instanceId: inst.id, name: inst.name || 'New character' });
        return inst?.id ?? null;
      },
    };
    return undefined;
  }, []);
  /** Every skin generated for the open character, so earlier ones stay pickable. */
  const [skins, setSkins] = useState<Array<{ path: string; label: string }>>([]);
  const openCustomizationRef = useRef<(() => void) | null>(null);
  // Live post-effect preview while customizing. Effects never reach UE (they're
  // composited over the <video> here), so they can't ride the descriptor path
  // like everything else. null = show whatever the instance has saved.
  const [effectPreview, setEffectPreview] =
    useState<{ effectId: string; effectStrength: number } | null>(null);
  // Settings modal, opened from Titlebar profile dropdown. Distinct
  // overlay from CustomizationOverlay so the two can't collide.
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Passthrough mode. When true, UnClaw does no inference of its own: a
  // user's external coding agent (Claude Code, ...) drives the avatar by
  // calling soul's /passthrough/speak, which the passthrough bridge (see
  // effect below) renders + dispatches to UE. The InputBar swaps its
  // composer for a "Passthrough mode enabled" banner. Session-only (never
  // persisted) — entered/exited via the unclaw://passthrough deep link so
  // a plain relaunch always comes back up in normal chat mode.
  const [passthrough, setPassthrough] = useState(false);
  // Which external agent is driving passthrough (Claude Code / Codex / ...),
  // pushed by soul from the shim's MCP handshake. Shown in the InputBar banner.
  const [passthroughAgent, setPassthroughAgent] = useState<{ name: string; project?: string | null } | null>(null);

  // Chat history side-pane. When true, the gray utility pane slides in
  // from the right and the workspace wrapper's right anchor animates
  // inward, physically pushing the streamed face in, rather than
  // overlaying it. The InputBar (with its status pills + screenshot
  // strip) ALSO slides into the pane region so the user can keep
  // typing while reading history. Toggled from the InputBar's expand
  // button. Closed by default; the pane is opt-in.
  const [chatPaneOpen, setChatPaneOpen] = useState(false);


  // Window width, drives the InputBar wrapper's animated left anchor
  // (it slides between the workspace bottom and the chat-pane bottom
  // as a single mounted unit so typing/voice state is never reset).
  // Tracked via ResizeObserver so it stays correct even when the user
  // drags the Electron window edge.
  const [winWidth, setWinWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 600,
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setWinWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (typeof w === 'number') setWinWidth(w);
    });
    ro.observe(document.documentElement);
    return () => {
      window.removeEventListener('resize', onResize);
      ro.disconnect();
    };
  }, []);

  // Pane width. The user can override it by dragging the resize handle on
  // the pane's left edge; `userPaneWidth` is null until they do, then
  // sticks at whatever pixel value they landed on. Persisted to
  // localStorage so the chosen width survives reloads.
  const [userPaneWidth, setUserPaneWidth] = useState<number | null>(() => {
    if (typeof localStorage === 'undefined') return null;
    const v = localStorage.getItem('unclaw.chatPaneWidth');
    return v ? Number(v) || null : null;
  });
  // The width the pane opened at, frozen for as long as it is open. The
  // window GROWS to hold the pane (see the layout effect below), so a width
  // that kept tracking the window would feed itself: wider window, wider
  // pane, wider window.
  const [openPaneWidth, setOpenPaneWidth] = useState<number | null>(null);
  const chatPaneWidth = openPaneWidth ?? paneWidthFor(winWidth, userPaneWidth);

  // Unified tool-event timeline. Each tool the escalation uses lands
  // here as its own timestamped item; ChatPane merges these with the
  // chat turns by ts and renders each tool as its own row in the
  // conversation stack at the moment it was called. Ephemeral
  // (in-memory only, reset across reloads), chat memory itself
  // persists, but tool annotations don't.
  const [toolEvents, setToolEvents] = useState<Array<{
    id: number;
    ts: number;
    label: string;
  }>>([]);
  const toolEventIdRef = useRef(0);
  // Tracks the LAST label appended so consecutive identical statuses
  // ("thinking" → "thinking") don't spam the timeline with duplicates.
  const lastToolLabelRef = useRef<string>('');

  // Resize handler, owns a pointermove/pointerup pair on the document
  // so dragging continues even when the cursor leaves the 6px handle
  // strip. Clamped via the same min/max as paneWidthFor above so the
  // stage can't be reduced below 280px. Persists to localStorage so the
  // chosen width survives reloads.
  //
  // The stage gives up the space WHILE the handle is moving, because
  // resizing the OS window on every pointermove stutters. On release the
  // window takes the difference over and the stage springs back to the
  // width it had, so a wider pane costs a wider window, not a smaller her.
  // Aborts any in-flight pane drag's document listeners if AppMain unmounts
  // mid-drag (sign-out / reset flows): the only listener pair in this file
  // that otherwise had no unmount path.
  const paneDragAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => paneDragAbortRef.current?.abort(), []);
  const handlePaneResizeStart = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    // The stage's width right now, before the handle moves. The drag takes
    // its space from the stage; the release gives the stage this back and
    // lets the window carry the difference.
    const stageAtDragStart = window.innerWidth - (openPaneWidthRef.current ?? 0);
    // The width the handle is at, kept in the drag's own closure rather
    // than read back off a ref at the end: refs only catch up on render,
    // so a release in the same frame as the last move would have saved and
    // resized to the width before the drag.
    let dragged = openPaneWidthRef.current ?? PANE_MIN;
    paneDragAbortRef.current?.abort();
    const drag = new AbortController();
    paneDragAbortRef.current = drag;
    const onMove = (ev: PointerEvent) => {
      // Pane is right-anchored, so width = (winWidth - cursorX).
      const next = Math.round(
        Math.min(
          PANE_MAX,
          Math.max(PANE_MIN, window.innerWidth - 280),
          Math.max(PANE_MIN, window.innerWidth - ev.clientX),
        ),
      );
      dragged = next;
      setUserPaneWidth(next);
      setOpenPaneWidth(next);
    };
    const onUp = () => {
      drag.abort();
      // Persist the final width AFTER the drag ends so we don't write
      // localStorage on every pixel of motion.
      try {
        localStorage.setItem('unclaw.chatPaneWidth', String(dragged));
      } catch {
        // Ignore, quota / private browsing.
      }
      if (stageAtDragStart > 0) {
        // Hand the window the difference so the stage goes back to the
        // width it had when the drag began, with the pane now this wide.
        void window.electronAPI?.setWindowWidth?.(stageAtDragStart + dragged)
          .then((got) => { paneGrewByRef.current = Math.max(0, got - stageAtDragStart); });
      }
    };
    document.addEventListener('pointermove', onMove, { signal: drag.signal });
    document.addEventListener('pointerup', onUp, { signal: drag.signal });
  }, []);
  // Mirror userPaneWidth into a ref so the persist-on-up callback
  // captured at drag-start time can see the latest value.
  const userPaneWidthRef = useRef<number | null>(userPaneWidth);
  userPaneWidthRef.current = userPaneWidth;
  const openPaneWidthRef = useRef<number | null>(openPaneWidth);
  openPaneWidthRef.current = openPaneWidth;

  // The stage's width in pixels while it is being held still, else null.
  //
  // Opening the chat pane widens the WINDOW by the width of the pane, so
  // the streamed character keeps the exact size she had and the pane
  // arrives beside her instead of pushing her in. The window grows a frame
  // or two after React commits `chatPaneOpen`, though, and in that gap a
  // stage anchored `right: chatPaneWidth` would be a pane's width too
  // narrow: the stream would flinch inward and spring back. So the stage is
  // pinned to its current pixel width for the length of the gap, and only
  // goes back to following the window once the width has actually landed.
  const [heldStage, setHeldStage] = useState<number | null>(null);
  // How much wider the window actually got to hold the pane. Closing takes
  // exactly that back, so a grow the display could only partly grant, or
  // could not grant at all, still closes to the right width instead of
  // subtracting a pane that was never there.
  const paneGrewByRef = useRef(0);
  useLayoutEffect(() => {
    // A layout effect, not an effect: this runs in the same frame as the
    // open, before the browser paints, so there is no squeezed frame.
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    const live = typeof window !== 'undefined' ? window.innerWidth : 0;
    let done = false;
    if (chatPaneOpen) {
      const want = paneWidthFor(live, userPaneWidthRef.current);
      setOpenPaneWidth(want);
      setHeldStage(live);
      if (!api?.setWindowWidth) {
        // Browser dev, or an older preload: no window to widen, so the
        // stage gives up the space the way it always did.
        setHeldStage(null);
        return undefined;
      }
      void api.setWindowWidth(live + want).then((got) => {
        paneGrewByRef.current = Math.max(0, got - live);
        if (!done) setHeldStage(null);
      });
    } else {
      const grew = paneGrewByRef.current;
      setHeldStage(Math.max(280, live - grew));
      if (!api?.setWindowWidth || grew <= 0) {
        setHeldStage(null);
        setOpenPaneWidth(null);
        paneGrewByRef.current = 0;
        return undefined;
      }
      void api.setWindowWidth(live - grew).then(() => {
        paneGrewByRef.current = 0;
        if (done) return;
        setHeldStage(null);
        setOpenPaneWidth(null);
      });
    }
    return () => { done = true; };
  }, [chatPaneOpen]);

  // Where the stage ends. While the pane is open the window is wider by the
  // pane's width, so this lands on the same pixel width the stage had
  // before; if the display had no room to grow, the window came back
  // smaller than asked and the stage absorbs whatever is left over.
  const paneInset = chatPaneOpen ? chatPaneWidth : 0;

  // The input bar's height, measured rather than assumed: it grows with
  // attachments and the persona row, and the pane's foot is built to match
  // it so the two bottoms line up across the window.
  const [barHeight, setBarHeight] = useState(96);
  const barObserverRef = useRef<ResizeObserver | null>(null);
  const barBoxRef = useCallback((el: HTMLDivElement | null) => {
    barObserverRef.current?.disconnect();
    barObserverRef.current = null;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height;
      if (typeof h === 'number' && h > 0) setBarHeight(Math.round(h));
    });
    ro.observe(el);
    barObserverRef.current = ro;
  }, []);
  useEffect(() => () => barObserverRef.current?.disconnect(), []);
  // `minWidth` rather than a `winWidth - 280` clamp: the stage has to track
  // the REAL window, and winWidth is React's copy of it, a resize event
  // behind. Opening the pane resizes the window, so that copy is stale at
  // exactly the moment the stage is laid out, and the stage came out a
  // hundred pixels too wide for as long as it took the event to land. CSS
  // resolves both the anchor and the floor against the window itself.
  const stageBox: CSSProperties = heldStage != null
    ? { left: 0, width: heldStage, minWidth: 280 }
    : { left: 0, right: paneInset, minWidth: 280 };

  // Refs to each widget icon so SheetPanel can restore focus on close.
  const reminderRef = useRef<HTMLButtonElement | null>(null);
  const stocksRef = useRef<HTMLButtonElement | null>(null);
  const newsRef = useRef<HTMLButtonElement | null>(null);
  const weatherRef = useRef<HTMLButtonElement | null>(null);
  const wardrobeRef = useRef<HTMLButtonElement | null>(null);
  const triggerRefs = useMemo(() => ({
    reminders: reminderRef,
    stocks: stocksRef,
    news: newsRef,
    weather: weatherRef,
    wardrobe: wardrobeRef,
  }), []);

  // Rail-badge state, fetched at the App level so the badges
  // populate even before the user has ever opened the corresponding
  // panel. The panels still own their own fetch loop for their full
  // content; this is just the lightweight count/aggregate snapshot.
  const [remindersCount, setRemindersCount] = useState(0);
  // Open reminders, for the glance under the greeting (the bell left the
  // rail 2026-09-15). Refetched whenever the panel reports a count change
  // so a completed or deleted row leaves the glance immediately.
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [greetingHeight, setGreetingHeight] = useState(150);

  // Auth session, fetched at app start from safeStorage.
  //   undefined: still resolving (don't render anything auth-dependent)
  //   null:      no valid session, show SignInScreen
  //   object:    signed in
  // A signed-in account is now required: there is no guest path, so the
  // SignInScreen renders whenever `authToken` resolves to null.
  const [authToken, setAuthToken] = useState<string | null | undefined>(undefined);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);

  // User profile, fetched at app start. `null` means soul has no
  // profile yet, which triggers the onboarding wizard in firstRun mode.
  // `undefined` means the fetch hasn't resolved yet (we render nothing
  // profile-dependent until then to avoid a flash of "Aryan").
  const [profile, setProfile] = useState<UserSettings | null | undefined>(undefined);
  // Bumped to force a full UE character re-init without a stream disconnect.
  // A "reset session" / "reset account" tells UE to drop back to the blank
  // stage; bumping this re-runs the connect-time reconcile driver so the
  // frontend re-drives + re-dresses the character on the fresh UE session
  // (otherwise the stale initialResolvedRef leaves the stage blank).
  const [ueSessionEpoch, setUeSessionEpoch] = useState(0);
  // True after a sign-in that changed the machine's owning account: the prior
  // owner's API keys were cleared (keys are local secrets, never synced), so we
  // surface a one-time banner telling the user to re-enter them.
  const [apiKeysNotice, setApiKeysNotice] = useState(false);
  // Store toast: 'added' fires when a purchase lands (entitlement appears),
  // 'ready' fires when a bought character finishes downloading + mounting.
  // null = nothing to show.
  const [storeToast, setStoreToast] = useState<{ kind: 'added' | 'ready'; ids: string[] } | null>(null);

  // Cloud-sync the character roster (added/renamed instances + each one's
  // wardrobe) by folding it into the UserSettings blob so the full setup —
  // everything except the device-local API keys — follows the account across
  // devices. Refs keep the sync effect's deps minimal (fire on roster change
  // only) while still reading the latest profile/token.
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const authTokenRef = useRef(authToken);
  authTokenRef.current = authToken;
  const authUserRef = useRef(authUser);
  authUserRef.current = authUser;
  // Filled once showVoiceNotice exists (declared later in this component).
  const showVoiceNoticeRef = useRef<((text: string, kind: 'mic' | 'camera' | 'generic') => void) | null>(null);
  const stackRef = useRef(agentStack);
  stackRef.current = agentStack;
  // Set just before a cloud→local roster restore so the resulting roster
  // change doesn't immediately echo the same data back up to the cloud.
  const suppressRosterPushRef = useRef(false);
  // Skip the very first effect run (initial localStorage hydration) — only a
  // genuine user-driven roster change should push.
  // ONE push for both. Built from LIVE refs (never a sign-in snapshot),
  // debounced so a wardrobe save (which changes the roster and the room in
  // the same tick) goes out as a single document, queued and versioned in
  // services/settingsSync so nothing is blind or lost. The suppress flags
  // are consumed per source, so a cloud hydrate of one never swallows a
  // user's edit of the other.
  const envRef = useRef(environment);
  envRef.current = environment;
  const suppressEnvPushRef = useRef(false);
  const lastSyncedStackRef = useRef(agentStack);
  const lastSyncedEnvRef = useRef(environment);
  const pushTimerRef = useRef<number | null>(null);
  useEffect(() => {
    let rosterChanged = agentStack !== lastSyncedStackRef.current;
    let envChanged = environment !== lastSyncedEnvRef.current;
    if (rosterChanged && suppressRosterPushRef.current) { suppressRosterPushRef.current = false; rosterChanged = false; }
    if (envChanged && suppressEnvPushRef.current) { suppressEnvPushRef.current = false; envChanged = false; }
    lastSyncedStackRef.current = agentStack;
    lastSyncedEnvRef.current = environment;
    if (!rosterChanged && !envChanged) return;
    // Only sync for an onboarded account. Pre-onboarding the roster is just
    // base Grace and there's no profile to attach it to yet. Signed-out
    // edits still queue (the pending flag survives to the next sign-in).
    if (!profileRef.current) return;
    if (pushTimerRef.current != null) window.clearTimeout(pushTimerRef.current);
    pushTimerRef.current = window.setTimeout(() => {
      pushTimerRef.current = null;
      const prof = profileRef.current;
      if (!prof) return;
      void requestSettingsPush(
        { ...prof, roster: stackRef.current, environment: envRef.current },
        authTokenRef.current ?? null,
        authUserRef.current?.id ?? null,
      );
    }, 600);
  }, [agentStack, environment]);
  // The glance column's watchlist and weather places: account config like
  // the roster, saved the same way (soul mirror plus the versioned cloud
  // push, which keeps a pending copy until the cloud acknowledges it).
  const handleGlanceChange = useCallback((glance: GlancePrefs) => {
    const prof = profileRef.current;
    if (!prof) return;
    const next = { ...prof, glance };
    profileRef.current = next;
    setProfile(next);
    void requestSettingsPush(
      { ...next, roster: stackRef.current, environment: envRef.current },
      authTokenRef.current ?? null,
      authUserRef.current?.id ?? null,
    );
  }, []);
  // Sync status: an expired session is told, not swallowed. The pending
  // document stays and goes up after the next sign-in.
  useEffect(() => onSyncStatus((st, d) => {
    if (st === 'auth-lost') {
      showVoiceNoticeRef.current?.('Your sign-in expired, so changes are only saved on this Mac. Sign in again to keep syncing.', 'generic');
    } else if (st === 'error') {
      console.warn('[settings] sync error', d);
    }
  }), []);
  // Retry anything pending when the stream reconnects, and on a slow beat.
  useEffect(() => {
    if (connectionState === 'connected') retrySettingsPush(authTokenRef.current ?? null, authUserRef.current?.id ?? null);
    const id = window.setInterval(() => retrySettingsPush(authTokenRef.current ?? null, authUserRef.current?.id ?? null), 60_000);
    return () => window.clearInterval(id);
  }, [connectionState]);
  // Wizard visibility + mode. 'first' = no profile yet, can't be cancelled.
  // 'edit' = user reopened to tweak; cancel returns to chat.
  // null = wizard closed.
  const [wizardMode, setWizardMode] = useState<'first' | 'edit' | null>(null);
  // Live mirror of the Identity step's name input. The Wizard streams
  // it up via `onIdentityNameChange` so the Greeting on the workspace
  // (rendered alongside the wizard panel) can echo "good evening,
  // <name>" as the user types, they see their name take effect
  // before they hit Continue. Empty while the field is blank.
  const [wizardLiveName, setWizardLiveName] = useState('');

  // Close the chat pane whenever the onboarding wizard opens (any
  // mode, first-run auto-mount, edit via the pencil, or reset).
  // The wizard occupies the same bottom slot as the InputBar and
  // expects the workspace to be full-width; leaving the pane open
  // would crowd both. Placed here (after wizardMode is declared and
  // after setChatPaneOpen exists higher up) to avoid the TDZ error
  // we hit when the effect was hoisted nearer the chat-pane state.
  useEffect(() => {
    if (wizardMode) setChatPaneOpen(false);
  }, [wizardMode]);
  // Same for character setup: the sheet takes the dock, so a chat pane left
  // open would sit behind it with nothing to type into.
  useEffect(() => {
    if (setupFor) { setChatPaneOpen(false); setActiveWidget(null); }
  }, [setupFor]);
  // And for the Add character picker, which covers the whole window. The
  // pane stops being rendered under it either way; left open it would also
  // hold the window at its widened size around nothing.
  useEffect(() => {
    if (addPickerOpen) setChatPaneOpen(false);
  }, [addPickerOpen]);

  // Apply the user's custom assistant name (set in onboarding) only on
  // the default Grace persona, Mark stays Mark. This way the user can
  // rename their primary assistant without affecting the alternate
  // persona slot. The override flows through into displayName + the
  // in-prompt voice the LLM hears, so every surface that says "Grace"
  // (greeting, AgentSwitcher, Whisper prompt, system extension) picks
  // up the new name automatically.
  // Catalog lookup + the characters still addable (available, not yet in the
  // roster). "Available" = the whole catalog for now; the UE
  // `installedCharacters` reply will narrow this to downloaded characters.
  const agentById = useMemo(
    () => ({
      ...(Object.fromEntries(AGENTS.map((a) => [a.agentId, a] as const)) as Record<string, Agent>),
      // Resolvable for roster/name/wardrobe purposes, but never a store card
      // (storeEntries maps AGENTS only).
      [GENERIC_MALE_AGENT.agentId]: GENERIC_MALE_AGENT,
      [UNIFIED_AGENT.agentId]: UNIFIED_AGENT,
    }),
    [],
  );
  // Store gating. A character is pickable only when OWNED (bought, or a free
  // base character) AND INSTALLED (its pak is present so UE can render it).
  //   owned + installed   -> pick (add an instance)
  //   owned + !installed  -> download the pak
  //   !owned              -> buy (opens a Polar checkout)
  // Until UE reports installs, treat everything as installed so dev + older
  // builds still work.
  const isOwned = useCallback(
    (id: string) => BASE_CHARACTER_IDS.includes(id) || (ownedCharacterIds?.includes(id) ?? false),
    [ownedCharacterIds],
  );
  const isInstalled = useCallback(
    (id: string) => {
      // Base characters ship in the app — always present.
      if (BASE_CHARACTER_IDS.includes(id)) return true;
      // Paid characters: the pak on disk locally is the source of truth (we
      // downloaded it). UE's mount report is a secondary signal (e.g. a dev
      // build with paks baked into Content/Paks).
      if (localInstalledIds.includes(id)) return true;
      return installedCharacterIds === null ? false : installedCharacterIds.includes(id);
    },
    [localInstalledIds, installedCharacterIds],
  );
  const storeEntries: StoreEntry[] = useMemo(
    () => AGENTS.map((a) => ({
      agent: a,
      owned: isOwned(a.agentId),
      installed: isInstalled(a.agentId),
      clawsCost: CHARACTER_CLAW_COST,
      sku: a.agentId,
      downloading: pakProgress[a.agentId] ?? null,
    })),
    [isOwned, isInstalled, pakProgress],
  );
  const storeBundle = useMemo(
    () => ({ priceUsd: BUNDLE_PRICE_USD, sku: BUNDLE_SKU, owned: PAID_CHARACTER_IDS.every((id) => isOwned(id)) }),
    [isOwned],
  );

  const onAddSlot = selectedInstanceId === ADD_SLOT;
  // Live mirror of onAddSlot for async listeners (agentSwitchFailed, the
  // reconcile reply). While the Add picker is open the stage is DELIBERATELY
  // blank — reconcile/retry must NOT drive the last agent back onto it, or it
  // reappears behind the picker AND leaves the state too tangled for Cancel to
  // restore cleanly. Assigned in render so it's current before effects run.
  const onAddSlotRef = useRef(onAddSlot);
  onAddSlotRef.current = onAddSlot;
  const currentInstance = onAddSlot
    ? null
    : agentStack.find((i) => i.id === selectedInstanceId) ?? agentStack[0];
  // A new character is being set up. Like onboarding, this owns the whole
  // window: the sheet in the dock, the character, and nothing else. Naming a
  // character while the greeting, the glance column and a live character
  // switcher sat around it made setup read as a popup over a running app.
  // The Share sheet takes the same slot and the same focus as setup.
  const setupActive = !!setupFor || !!shareFor;
  const activeAgentId = currentInstance?.agentId ?? null;

  // Placed after currentInstance is declared, deliberately: the dependency
  // array is evaluated during render, so an earlier position is a temporal
  // dead zone at runtime even though tsc stays quiet about it.
  useEffect(() => {
    if (!customizationActive) return;
    const id = currentInstance?.identity?.sessionId
      ?? currentInstance?.identity?.dnaPath?.split('/Identity/')[1]?.split('/')[0];
    const api = window.electronAPI?.identity;
    if (!id || !api?.listBasecolors) { setSkins([]); return; }
    let alive = true;
    void api.listBasecolors({ localId: id }).then((r) => {
      if (alive) setSkins(r?.skins ?? []);
    }).catch(() => { /* the picker just stays empty */ });
    return () => { alive = false; };
  }, [customizationActive, currentInstance?.identity?.dnaPath, currentInstance?.identity?.sessionId]);

  const activeInstanceName = currentInstance?.name?.trim() || null;

  // persona = AI voice + chat memory. Falls back to Grace for characters with
  // no defined personality and while the Add picker is open. A renamed
  // instance carries its name into the voice; base Grace also honors the
  // onboarding custom name.
  const personaCustomName =
    activeInstanceName
    ?? (selectedInstanceId === BASE_INSTANCE_ID ? profile?.agent_name ?? null : null);
  // Resolve by the stable agent TYPE id (grace/mark/ava/goblin/chris/joi), not
  // the display name. A renamed instance keeps the type's persona + voice; only
  // the name is swapped. Unknown id (Add slot) -> Grace.
  const persona = characterFor(activeAgentId, personaCustomName);
  // Voice follows the photo-read gender for generated characters: feminine ->
  // Grace's voice, masculine -> Mark's. Preset agents have no identity gender,
  // so they keep their own.
  const personaVoicesBase = voicesForInstance(
    activeAgentId, currentInstance?.identity?.gender ?? null, personaCustomName, currentInstance?.voiceFrom);
  // The character's own personality (import setup), sent with every chat.
  const personaVibe = currentInstance?.vibe;
  // A cloned voice assigned to this instance replaces the character's stem
  // on the local clone engines; the cloud engines keep the character's ids.
  const personaVoices = currentInstance?.voice
    ? { ...personaVoicesBase, pocket: currentInstance.voice, chatterbox: currentInstance.voice }
    : personaVoicesBase;
  // Companion surfaces (the Chrome panel) chat through soul's
  // RPC path, which knows nothing about the renderer's character profiles:
  // without this push they spoke with the globally-saved BYOK voice and the
  // default persona no matter who was on stage (2026-08-27: Chris on stage,
  // Grace's voice and prompt in the panel). Push the active agent's context
  // on every change; retry through soul's boot window and re-push when soul
  // respawns on new ports. Soul persists it, so restarts stay correct.
  const personaVoicesKey = JSON.stringify(personaVoices);
  useEffect(() => {
    let cancelled = false;
    const push = async () => {
      for (const delayMs of [0, 2000, 5000, 10000, 20000, 30000]) {
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        if (cancelled) return;
        try {
          const res = await fetch(`${getSoulBaseUrl()}/companion/context`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              agent_id: activeAgentId,
              label: persona.displayName,
              prompt: persona.prompt,
              voices: JSON.parse(personaVoicesKey),
            }),
            signal: AbortSignal.timeout(3000),
          });
          if (res.ok) return;
        } catch { /* soul not up yet; retry above */ }
      }
    };
    void push();
    const unsub = subscribeSoulPorts(() => { void push(); });
    return () => { cancelled = true; unsub(); };
    // persona/personaVoices are recomputed objects each render; depend on
    // their stable string content, not identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAgentId, persona.displayName, persona.prompt, personaVoicesKey]);

  // Chat history is keyed by the ROSTER INSTANCE, not the persona — so two
  // Marks, a renamed Ava, and base Grace each remember independently (persona
  // collapses every non-Grace/Mark character onto Grace, which would otherwise
  // share one history). On the Add slot there's no live chat; park on base.
  const instanceKey = currentInstance?.id ?? BASE_INSTANCE_ID;
  // A character can hold several conversations now. The index lives in its own
  // key; the turns stay under `unclaw.chat.` so the account-reset wipe below
  // still sweeps them and useChatMemory is handed a longer id, unchanged.
  const sessions = useChatSessions(instanceKey);
  const memoryKey = chatMemoryKey(instanceKey, sessions.currentId);
  // Bumped after a cloud chat restore so useChatMemory re-reads localStorage and
  // the visible conversation refreshes without an instance switch.
  const [chatReloadNonce, setChatReloadNonce] = useState(0);
  const memory = useChatMemory(memoryKey, chatReloadNonce);

  // Keep the open conversation's name and its place in the browse list
  // current: the first thing the user says becomes the title, unless they
  // have typed one themselves.
  const turnCount = memory.turns.length;
  const noteActivityRef = useRef(sessions.noteActivity);
  noteActivityRef.current = sessions.noteActivity;
  const namedForKeyRef = useRef(memoryKey);
  useEffect(() => {
    // Switching conversations changes the key one render before the turns
    // catch up, so this fires once holding the PREVIOUS chat's messages.
    // Naming from those would title every new chat after the old one.
    if (namedForKeyRef.current !== memoryKey) {
      namedForKeyRef.current = memoryKey;
      return;
    }
    if (turnCount === 0) return;
    const firstUser = memory.turns.find((t) => t.role === 'user');
    noteActivityRef.current(firstUser?.content);
    // memory.turns is intentionally not a dependency: the count moving is the
    // signal, and the array identity changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnCount, memoryKey]);

  // Cloud-sync chat history (everything but API keys follows the account). The
  // active instance is the only one whose turns change, but we push the whole
  // gathered map so switching instances or clearing also syncs. Debounced so a
  // burst of turns collapses to one write. Skips the initial mount and the
  // restore-triggered change (suppress flag) so we never echo cloud data back.
  const chatSyncPrimedRef = useRef(false);
  const suppressChatPushRef = useRef(false);
  useEffect(() => {
    if (!chatSyncPrimedRef.current) { chatSyncPrimedRef.current = true; return; }
    if (suppressChatPushRef.current) { suppressChatPushRef.current = false; return; }
    // Remember the edit before the debounce, so a quit inside the 4 s window
    // (or a failed push) still gets reconciled on the next sign-in.
    markChatDirty();
    const token = authTokenRef.current;
    if (!token || !profileRef.current) return; // signed-in + onboarded only
    const t = setTimeout(() => { void pushCloudChat(token, gatherLocalChat()); }, 4000);
    return () => clearTimeout(t);
  }, [memory.turns]);

  // On-screen label: the instance's name, else the character's catalog name
  // ("Add" on the picker slot). Decoupled from persona so Ava/Goblin/etc. show
  // their own name even though the AI voice currently falls back to Grace.
  const characterName = onAddSlot
    ? 'Add'
    : activeInstanceName
      ?? (selectedInstanceId === BASE_INSTANCE_ID
        ? profile?.agent_name ?? AGENTS[0].name
        : (activeAgentId ? agentById[activeAgentId]?.name : null) ?? 'Grace');

  // Roster for the InputBar's dropdown switcher: each instance with its
  // on-screen name (same derivation as `characterName`). The Add slot is NOT
  // in this list — it's the separate + button.
  // While photo-identity is gated off, identity-host instances a previous
  // build (or a synced roster) left behind stay in the stack but drop out of
  // the switcher, so the feature is unreachable from every surface.
  const personaAgents = useMemo(
    () => agentStack
      .filter((i) => CUSTOM_CHARACTERS_ENABLED || !IDENTITY_HOSTS.has(i.agentId))
      .map((i) => ({
        id: i.id,
        name: i.name?.trim()
          || (i.id === BASE_INSTANCE_ID
            ? (profile?.agent_name ?? AGENTS[0].name)
            : (agentById[i.agentId]?.name ?? 'Grace')),
        // Roster rows show the character's face; custom builds have none
        // and the switcher falls back to the initial.
        portrait: agentPortrait(i.agentId),
      })),
    [agentStack, profile?.agent_name, agentById],
  );

  // Dressing-chain generation counter. Every dress run claims a fresh epoch;
  // switches / resets / disconnects bump it too, so an in-flight chain aborts
  // at its next send instead of dressing a character it no longer owns. This
  // is what stops "old instance's outfit lands on the character I just
  // switched to" — the chain used to keep running through the swap.
  const dressEpochRef = useRef(0);
  // Ref twin of `ueActiveAgentId` (declared with its listeners further down)
  // so switch-time callbacks can read "what is UE showing right now" without
  // re-subscribing on every answer. null = unknown / mid-transition.
  const ueActiveAgentRef = useRef<string | null>(null);
  // Ref to applyInstanceWardrobe (defined after the send plumbing below);
  // assigned right after its definition, same pattern as agentStackRef.
  const applyInstanceWardrobeRef = useRef<
    ((
      w: WardrobeSettings | null | undefined,
      agentId?: string | null,
      opts?: { scope?: DressScope; epoch?: number; instance?: AgentInstance | null },
    ) => Promise<void>) | null
  >(null);
  // The cross-class swap in flight: set when we emit agentSwitch (the scene
  // half of the wardrobe fires immediately under this epoch), consumed by the
  // characterReady listener (which finishes with the outfit half under the
  // SAME epoch, so it can't cancel a scene re-fire still in the air). A stale
  // entry is harmless: the epoch check rejects it.
  const pendingSwitchRef = useRef<{ agentId: string; epoch: number } | null>(null);
  // Retry state for UE's `agentSwitchFailed` (the C++ subsystem now broadcasts
  // it when a swap's cast fails / resolves to blank instead of stalling
  // silently). Holds the last switch we asked for so we can replay it, plus a
  // bounded retry counter. Reset to 0 on a genuinely new target and on
  // characterReady success; cleared when we give up (then reconcile).
  const lastSwitchTargetRef = useRef<
    { agentId: string; dir: number; wardrobe: WardrobeSettings | null } | null
  >(null);
  const switchRetryRef = useRef(0);
  const SWITCH_MAX_RETRIES = 3;
  // The agentId (lowercased) whose swap UE confirmed DISPATCHED via
  // `agentSwitchSuccess` (Swap to Character ran with a valid, latched id).
  // Distinguishes a genuine cast failure (dispatch succeeded, then the incoming
  // class wasn't a BP_CharacterBase / resolved blank -> replaying the identical
  // id just loops -> reconcile) from a swap that never dispatched (keep the
  // bounded retry). Cleared on characterReady success + when consumed by a
  // failure.
  const switchDispatchedRef = useRef<string | null>(null);
  // Non-null (a setTimeout id) while a "same character → blank → same character"
  // interstitial is mid-flight. UE's SwapCharacter no-ops when the target class
  // is already live (two roster instances of one character), so switching
  // between them doesn't transition. We route it through a blank frame for a
  // graceful fade. While set, the 'blank' rejection (agentSwitchFailed) is
  // expected and must not trigger the retry/reconcile.
  const sameIdBlankRef = useRef<number | null>(null);
  // How long the blank frame shows before the same character respawns.
  const SAME_ID_BLANK_MS = 380;

  const emitAgentSwitch = useCallback((
    agentId: string, dir: number, wardrobe?: WardrobeSettings | null,
  ) => {
    // Leaving a character obsoletes anything still being applied to it.
    dressEpochRef.current += 1;
    cancelScheduledIdleRevert();
    // MERGED SWITCH+DRESS: agentSwitch carries the wardrobe INDICES
    // (top/bottom/shoes/hair/eyelash/eyebrow) so UE can apply them inside the
    // swap graph. An UNSAVED slot goes as the character's DEFAULT index
    // (wardrobeDefaultsFor), not -1 — so a fresh character lands on its authored
    // look. The reliable application still runs at characterReady via the
    // changeWardrobeItem dress chain (which uses the same defaults).
    const def = wardrobeDefaultsFor(agentId);
    const idx = (v: number | undefined, fallback: number) =>
      (v == null || !Number.isFinite(v) ? fallback : Math.floor(v));
    pixelStreaming?.emitUIInteraction({
      EventType: 'agentSwitch',
      agentId,
      slideDir: dir,
      top:     idx(wardrobe?.topIndex,    def.top),
      bottom:  idx(wardrobe?.bottomIndex, def.bottom),
      shoes:   idx(wardrobe?.shoesIndex,  def.shoes),
      // GROOM SLOTS SHIP THE DEFAULTS, NEVER THE SAVED INDEX. Root cause of
      // the hair-not-applied-on-switch bug: the merged switch AND the
      // characterReady dress chain both applied the same saved groom index,
      // and the two async groom loads raced across the spawn window (UE
      // applies silently, no ack exists for groom slots, so the loss was
      // undetectable). The character now spawns on its authored groom and the
      // ready-dress chain is the SINGLE application path for saved grooming.
      hair:    def.hair,
      eyelash: def.lash,
      eyebrow: def.brow,
    });
  }, [pixelStreaming]);

  // Switch UE to an agent, handling the same-class case: UE's SwapCharacter
  // no-ops when the target class is already live (two roster instances of one
  // character), so no characterReady will ever fire — dress the incoming
  // instance directly instead of waiting on a signal that never comes.
  //
  // For a genuine cross-character swap, the wardrobe splits in two:
  //   scene (key light + backdrop) fires NOW, in parallel with UE's
  //     destroy/GC/async-load. Those are persistent-level actors; by the time
  //     the new character fades in, the room is already lit correctly.
  //   outfit waits for characterReady (the clothes need a body to hang on).
  // Also mark UE "in transition" so the fast path can't misfire off a stale
  // reading until characterReady lands.
  const switchUeToAgent = useCallback((
    agentId: string, dir: number, wardrobe?: WardrobeSettings | null,
  ) => {
    // A new switch supersedes any pending same-id blank interstitial.
    if (sameIdBlankRef.current != null) {
      window.clearTimeout(sameIdBlankRef.current);
      sameIdBlankRef.current = null;
    }
    const lc = agentId.toLowerCase();
    // Fresh spawn of `agentId`: emit the switch, arm the retry/dispatch state,
    // and record a pending switch so characterReady dresses the selected
    // instance under this epoch. The environment (key light + backdrop) is
    // GLOBAL, re-asserted at characterReady, so agentSwitch goes out alone.
    const spawnFresh = () => {
      emitAgentSwitch(agentId, dir, wardrobe);
      ueActiveAgentRef.current = null;
      // Reset retries only on a genuinely new target (a replay keeps counting).
      if (lastSwitchTargetRef.current?.agentId.toLowerCase() !== lc) {
        switchRetryRef.current = 0;
      }
      lastSwitchTargetRef.current = { agentId, dir, wardrobe: wardrobe ?? null };
      const epoch = ++dressEpochRef.current;
      pendingSwitchRef.current = { agentId: lc, epoch };
    };
    const alreadyLive =
      ueActiveAgentRef.current != null && ueActiveAgentRef.current === lc;
    if (alreadyLive) {
      // Same character CLASS, different roster instance (e.g. grace → grace).
      // UE's SwapCharacter no-ops when the class is already live, so a plain
      // re-switch doesn't transition and re-dressing in place snaps the outfit
      // with no motion. Route it through a blank frame — grace → blank → grace
      // — so the character fades out and back in, and characterReady fires again
      // to dress the incoming instance. Clear the switch state first so the
      // 'blank' rejection (agentSwitchFailed) can't replay the old target while
      // we wait for the timer.
      lastSwitchTargetRef.current = null;
      switchRetryRef.current = 0;
      switchDispatchedRef.current = null;
      pendingSwitchRef.current = null;
      emitAgentSwitch('blank', dir);      // clear the stage (bumps epoch, cancels idle)
      ueActiveAgentRef.current = null;
      sameIdBlankRef.current = window.setTimeout(() => {
        sameIdBlankRef.current = null;
        spawnFresh();                      // now NOT alreadyLive -> real respawn
      }, SAME_ID_BLANK_MS);
      return;
    }
    spawnFresh();
  }, [emitAgentSwitch]);
  // Live ref to switchUeToAgent so the agentSwitchFailed retry (and headless
  // drivers) can call the current fn without re-subscribing.
  const switchUeToAgentRef = useRef(switchUeToAgent);
  switchUeToAgentRef.current = switchUeToAgent;

  // Select a carousel target by INSTANCE id (or ADD_SLOT). ADD_SLOT clears the
  // stage (an unknown id makes UE blank the scene) and opens the picker; a real
  // instance switches UE to that instance's underlying character.
  const selectInstance = useCallback((targetId: string, dir: number) => {
    if (targetId === ADD_SLOT) {
      addReturnRef.current = onAddSlot
        ? agentStack[agentStack.length - 1]?.id ?? BASE_INSTANCE_ID
        : selectedInstanceId;
      setSelectedInstanceId(ADD_SLOT);
      setAddPickerOpen(true);
      // Going blank is DELIBERATE: UE can't cast "blank" to a BP_CharacterBase
      // so it fires agentSwitchFailed — which must NOT trigger the retry/replay
      // (that would drag the last agent back onto the stage behind the Add
      // picker). Clear all pending-switch state before emitting.
      lastSwitchTargetRef.current = null;
      switchRetryRef.current = 0;
      switchDispatchedRef.current = null;
      pendingSwitchRef.current = null;
      emitAgentSwitch('blank', dir); // "blank" card (empty class) -> UE clears the stage. NOT "none" (reserved FName == NAME_None, hits SwapToCharacter's IsNone guard)
      ueActiveAgentRef.current = null; // stage is clearing; nothing is live
    } else {
      const inst = agentStack.find((i) => i.id === targetId);
      setSelectedInstanceId(targetId);
      setAddPickerOpen(false);
      if (inst) switchUeToAgent(inst.agentId, dir, inst.wardrobe);
    }
  }, [onAddSlot, agentStack, selectedInstanceId, emitAgentSwitch, switchUeToAgent]);

  // Gate rescue: a roster synced from a build where photo-identity was ON can
  // land us on an identity-host instance that the switcher now hides. Without
  // this the user is parked on a character they cannot switch away from.
  useEffect(() => {
    if (CUSTOM_CHARACTERS_ENABLED) return;
    if (onAddSlot || !currentInstance) return;
    if (!IDENTITY_HOSTS.has(currentInstance.agentId)) return;
    const fallback = agentStack.find((i) => !IDENTITY_HOSTS.has(i.agentId));
    if (fallback) selectInstance(fallback.id, 1);
  }, [onAddSlot, currentInstance, agentStack, selectInstance]);

  // Companion-relayed commands. The Chrome panel asks soul to switch the
  // active character; soul queues it and main's lease poller forwards it
  // here, because THIS renderer owns the whole swap pipeline (descriptors,
  // wardrobe, environment) and nothing else can drive it.
  useEffect(() => {
    const off = window.electronAPI?.directSurface?.onCompanionCmd?.((cmd) => {
      if (cmd.type === 'switch_agent' && cmd.id) {
        console.log(`[companion] switch_agent -> ${cmd.id}`);
        selectInstance(cmd.id, 1);
      }
    });
    return off;
  }, [selectInstance]);

  const handlePickAgent = useCallback((agentId: string) => {
    const id = addInstance(agentId);
    setSelectedInstanceId(id);
    setAddPickerOpen(false);
    // A brand-new instance has no saved wardrobe; the same-class fast path
    // in switchUeToAgent just no-ops the dress, which is correct (authored
    // defaults, or whatever the stage already shows for this class).
    switchUeToAgent(agentId, 1, null);
  }, [addInstance, switchUeToAgent]);

  const handleCancelAdd = useCallback(() => {
    const back = addReturnRef.current || BASE_INSTANCE_ID;
    const inst = agentStack.find((i) => i.id === back) ?? agentStack[0];
    // Setting the selected instance updates wardrobeTargetRef (via its effect),
    // which is what the reconcile driver reads as its target.
    setSelectedInstanceId(inst?.id ?? BASE_INSTANCE_ID);
    setAddPickerOpen(false);
    // Don't blind-switch back. Re-run the reconcile driver (the same path as
    // connect / reset): it asks UE which character it's on and only switches
    // when UE isn't already showing this instance's agent, otherwise it just
    // re-dresses. Avoids a redundant reload when returning to the same agent.
    setUeSessionEpoch((e) => e + 1);
  }, [agentStack]);

  const handleRemoveInstance = useCallback((instanceId: string) => {
    if (instanceId === BASE_INSTANCE_ID) return;
    removeInstance(instanceId); // also drops this instance's saved wardrobe (lives on the instance)
    // Wipe this instance's chat history too, so a freed slot doesn't leave an
    // orphaned `unclaw.chat.<id>` blob lingering in localStorage.
    try { localStorage.removeItem(`unclaw.chat.${instanceId}`); } catch { /* ignore */ }
    if (selectedInstanceId === instanceId) {
      setSelectedInstanceId(BASE_INSTANCE_ID);
      // Falling back to base: if the removed instance shared base's character
      // class (a second Grace), UE won't re-spawn — dress base's look directly.
      const base = agentStack.find((i) => i.id === BASE_INSTANCE_ID);
      switchUeToAgent(BASE_AGENT, -1, base?.wardrobe);
    }
  }, [removeInstance, selectedInstanceId, switchUeToAgent, agentStack]);

  // Listen for UE's `installedCharacters` report (sent on connect, on request,
  // and after each pak mount) and narrow the addable set to it. Shares the PS
  // response channel with the wardrobe acks; we filter by EventType.
  useEffect(() => {
    if (!pixelStreaming) return;
    const onResponse = (raw: string) => {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { return; }
      if (!parsed || typeof parsed !== 'object') return;
      const msg = parsed as { EventType?: unknown; ids?: unknown };
      if (msg.EventType !== 'installedCharacters' || !Array.isArray(msg.ids)) return;
      const ids = (msg.ids as unknown[]).filter((x): x is string => typeof x === 'string');
      setInstalledCharacterIds(ids);
      console.log('[installedCharacters] ←', ids);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ps = pixelStreaming as any;
    ps.addResponseEventListener?.('unclaw-installed-router', onResponse);
    return () => ps.removeResponseEventListener?.('unclaw-installed-router');
  }, [pixelStreaming]);

  // On connect, prompt UE for the current installed/loaded set.
  useEffect(() => {
    if (connectionState !== 'connected' || !pixelStreaming) return;
    pixelStreaming.emitUIInteraction({ EventType: 'getInstalledCharacters' });
  }, [connectionState, pixelStreaming]);

  // ----------------------------------------------------------------------
  // Character store: entitlements + checkout + pak download.
  // ----------------------------------------------------------------------
  // Re-read which paks are on disk locally (after a download, or on launch).
  const refreshLocalInstalled = useCallback(async () => {
    try {
      const res = await window.electronAPI?.characterStore?.listInstalled?.();
      if (res?.ids) setLocalInstalledIds(res.ids);
      setStaleInstalledIds(res?.stale ?? []);
    } catch (err) {
      console.warn('[store] local installed list failed', err);
    }
  }, []);
  useEffect(() => { void refreshLocalInstalled(); }, [refreshLocalInstalled]);

  // Claws balance: fetch on sign-in (seeds the 250 starting balance for a new
  // account), clear on sign-out.
  const refreshClaws = useCallback(async () => {
    if (!authToken) { setClawsBalance(null); return; }
    const b = await fetchClaws(authToken);
    if (b != null) setClawsBalance(b);
  }, [authToken]);
  useEffect(() => { void refreshClaws(); }, [refreshClaws]);
  // Auto-dismiss the "not enough claws" notice.
  useEffect(() => {
    if (!clawsNotice) return;
    const t = window.setTimeout(() => setClawsNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [clawsNotice]);
  // Auto-dismiss the pipeline error notice (a touch longer so the user can read it).
  useEffect(() => {
    if (!pipelineError) return;
    const t = window.setTimeout(() => setPipelineError(null), 9000);
    return () => window.clearTimeout(t);
  }, [pipelineError]);

  // Award 1 claw for a SUCCESSFUL interaction only. Called from the chat
  // success paths (real assistant reply received), never at send time, so a
  // failed turn (bad key, missing model, provider down) earns nothing. The
  // server (/claws/earn) is authoritative; we bump optimistically then
  // reconcile. Best-effort + fire-and-forget.
  const awardClawForInteraction = useCallback(() => {
    const tok = authTokenRef.current;
    if (!tok) return;
    setClawsBalance((b) => (b == null ? b : b + 1));
    void earnClaws(tok, 1).then((nb) => { if (nb != null) setClawsBalance(nb); });
  }, []);

  const refreshEntitlements = useCallback(async () => {
    if (!authToken) return;
    try {
      const next = await fetchEntitlements(authToken);
      // Diff against the prior owned set to detect a fresh purchase (a paid id
      // we didn't own before). Skip the very first load (prev === null) so we
      // don't toast on sign-in. The functional update gives us the prior set
      // without threading it through deps.
      setOwnedCharacterIds((prev) => {
        if (prev) {
          const added = next.filter(
            (id) => !prev.includes(id) && PAID_CHARACTER_IDS.includes(id),
          );
          if (added.length) setStoreToast({ kind: 'added', ids: added });
        }
        return next;
      });
    } catch (err) {
      console.warn('[store] entitlements fetch failed', err);
    }
  }, [authToken]);

  // Auto-dismiss the store toast. 'ready' lingers a touch longer than 'added'.
  useEffect(() => {
    if (!storeToast) return;
    const t = window.setTimeout(() => setStoreToast(null), storeToast.kind === 'ready' ? 6000 : 8000);
    return () => window.clearTimeout(t);
  }, [storeToast]);

  // Fetch the owned set on sign-in; clear it on sign-out.
  useEffect(() => {
    if (!authToken) { setOwnedCharacterIds(null); return; }
    void refreshEntitlements();
  }, [authToken, refreshEntitlements]);

  // Pak download byte-progress from the main process.
  useEffect(() => {
    const api = window.electronAPI?.characterStore;
    if (!api?.onPakProgress) return;
    return api.onPakProgress(({ characterId, downloaded, total }) => {
      setPakProgress((p) => ({ ...p, [characterId]: total > 0 ? downloaded / total : 0 }));
    });
  }, []);

  // unclaw:// deep link from the Polar checkout-complete page -> refresh
  // entitlements immediately (polling is the fallback while the browser tab
  // is open). Also drains any link that arrived during cold start.
  //
  // Passthrough mode also enters via a deep link: the /unclaw skill runs
  // `open "unclaw://passthrough"`, which cold-starts (or focuses) the app
  // and lands here. `unclaw://passthrough?off` exits back to normal chat.
  useEffect(() => {
    const onLink = (url: string) => {
      if (/store|purchased|checkout/.test(url)) void refreshEntitlements();
      // The Unreal exporter's Send to Unclaw: unclaw://import?path=<.unclawchar>.
      // Only the file type is checked here; the main process validates the
      // package itself (paths, checksums, format) before anything is staged.
      if (/^unclaw:\/\/import\b/.test(url)) {
        let pkg: string | null = null;
        try { pkg = new URL(url).searchParams.get('path'); } catch { pkg = null; }
        if (pkg && /\.unclawchar$/i.test(pkg)) {
          setUnrealHandoff((h) => ({ path: pkg as string, n: (h?.n ?? 0) + 1 }));
          setAddCustomOpen(true);
        } else {
          console.warn('[deep-link] import link without a .unclawchar path:', url);
        }
      }
      if (/^unclaw:\/\/passthrough/.test(url)) {
        setPassthrough(!/[?&]off\b/.test(url));
        // Deliberately NO focusWindow() here. This link fires whenever the
        // agent's shim (re)launches passthrough , including mid-session, on
        // a speak that raced a socket reconnect. Stealing key status then
        // yanks the user out of the terminal they are working in, which is
        // the whole point of an always-on-top companion NOT doing. The
        // window is already floating above everything, so it is visible
        // without being frontmost.
      }
    };
    const off = window.electronAPI?.onDeepLink?.(onLink);
    void window.electronAPI?.getPendingDeepLink?.().then((u) => { if (u) onLink(u); });
    return () => { off?.(); };
  }, [refreshEntitlements]);

  // Poll entitlements for a couple of minutes after a checkout opens, so the
  // purchase lands even if the deep link is missed.
  const startCheckoutPoll = useCallback(() => {
    if (checkoutPollRef.current != null) return;
    let ticks = 0;
    const id = window.setInterval(() => {
      ticks += 1;
      void refreshEntitlements();
      if (ticks >= 40) { // ~2 min at 3s
        window.clearInterval(id);
        checkoutPollRef.current = null;
      }
    }, 3000);
    checkoutPollRef.current = id;
  }, [refreshEntitlements]);

  useEffect(() => () => {
    if (checkoutPollRef.current != null) window.clearInterval(checkoutPollRef.current);
  }, []);

  // The all-access bundle stays on Polar (real money); individual characters
  // are unlocked by spending claws. The picker calls onBuy(sku) for both — sku
  // is the bundle SKU for the bundle, else a character id.
  const handleBuy = useCallback(async (sku: string) => {
    if (!authToken) return;
    if (sku === BUNDLE_SKU) {
      try {
        const { url } = await createCheckout(authToken, sku);
        await window.electronAPI?.authOpenExternal?.(url);
        startCheckoutPoll();
      } catch (err) {
        console.warn('[store] checkout failed', err);
      }
      return;
    }
    // Individual character → spend claws. The worker deducts + grants the
    // entitlement; we then refresh owned (which triggers the auto-download).
    const res = await spendOnCharacter(authToken, sku);
    if (res.balance != null) setClawsBalance(res.balance);
    if (res.ok) {
      const name = agentById[sku]?.name ?? sku;
      setStoreToast({ kind: 'added', ids: [sku] });
      void refreshEntitlements();
      console.log(`[claws] unlocked ${name}, balance ${res.balance}`);
    } else if (res.reason === 'insufficient') {
      setClawsNotice(`Not enough claws. ${agentById[sku]?.name ?? 'This character'} costs ${CHARACTER_CLAW_COST}. Earn more by chatting.`);
    } else if (res.reason === 'already_owned') {
      void refreshEntitlements();
    }
  }, [authToken, startCheckoutPoll, refreshEntitlements, agentById]);

  // Install a paid character's cloned voice (supertonic + kokoro), gated by the
  // same entitlement as the pak. Idempotent + best-effort: skips the gated fetch
  // when both files are already on disk, and a failure just leaves the avatar on
  // the generic fallback voice until the next attempt. Without this, a purchased
  // character streams the wrong (default F1) voice.
  const ensureCharacterVoices = useCallback(async (agentId: string) => {
    if (!authToken) return;
    const api = window.electronAPI?.characterStore;
    if (!api?.hasVoices || !api?.downloadVoices) return;
    try {
      const present = await api.hasVoices({ characterId: agentId });
      if (present?.ok && present.complete) return; // already on disk
      const files = await fetchVoiceUrls(authToken, agentId);
      if (!files.length) return;
      const res = await api.downloadVoices({ characterId: agentId, files });
      if (!res?.ok) console.warn('[store] voice install failed', agentId, res?.error);
    } catch (err) {
      console.warn('[store] voice install error', agentId, err);
    }
  }, [authToken]);

  const handleDownloadPak = useCallback(async (agentId: string) => {
    if (!authToken) return;
    const api = window.electronAPI?.characterStore;
    if (!api?.downloadPak) return;
    try {
      setPakProgress((p) => ({ ...p, [agentId]: 0 }));
      const url = await fetchDownloadUrl(authToken, agentId);
      const res = await api.downloadPak({ characterId: agentId, url });
      if (res?.ok) {
        // Mid-session mount: when the pak was staged into the UE sandbox
        // container, ask UE to mount it now so the character is usable without
        // a relaunch. (On the next launch run_soul boot-mounts it regardless,
        // so this is best-effort.) Then re-scan so installedCharacters
        // refreshes and the card flips from "download" to pickable.
        if (res.mountPath) {
          pixelStreaming?.emitUIInteraction({ EventType: 'mountCharacterPak', pakPath: res.mountPath });
        }
        pixelStreaming?.emitUIInteraction({ EventType: 'getInstalledCharacters' });
        // Optimistically mark it installed so the card flips to "ready" right
        // away (UE's installedCharacters reply confirms it a beat later), and
        // fire the "ready" toast.
        setInstalledCharacterIds((prev) => (prev && !prev.includes(agentId) ? [...prev, agentId] : prev));
        void refreshLocalInstalled(); // pak is now on disk
        void ensureCharacterVoices(agentId); // gated cloned voice, so it doesn't speak in F1
        setStoreToast({ kind: 'ready', ids: [agentId] });
      } else {
        // Leave the card on "download" so the user can retry by clicking it,
        // and drop the auto-download guard so a later entitlement refresh can
        // re-attempt a transient failure.
        console.warn('[store] pak download failed', res?.error);
        provisionedRef.current.delete(agentId);
      }
    } catch (err) {
      console.warn('[store] pak download error', err);
      provisionedRef.current.delete(agentId);
    } finally {
      setPakProgress((p) => { const n = { ...p }; delete n[agentId]; return n; });
    }
  }, [authToken, pixelStreaming, ensureCharacterVoices]);

  // Eager character provisioning — the deliberate startup step that makes sure
  // every character the user OWNS is fully present locally before they'd reach
  // for it, instead of lazily downloading mid-session where a half-ready
  // character could break a switch. Runs the moment entitlements resolve (right
  // after sign-in / app start) and again whenever ownership grows (a purchase).
  //
  // Per owned paid character, idempotently (a per-id guard, cleared on failure
  // so a flaky network retries on the next entitlement refresh):
  //   - pak present (staged on disk OR baked into the build — Windows chunked
  //     builds ship paid chunks; UE reports those via installedCharacterIds) ->
  //     just ensure the cloned voice is on disk, so it never falls back to F1.
  //   - pak missing -> download it (handleDownloadPak also installs the cloned
  //     voice and mounts the pak mid-session so it's usable now).
  // The base character streams throughout; the + menu shows per-character
  // download progress and won't let you switch to one that isn't ready yet.
  const provisionedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!authToken || !ownedCharacterIds) return;
    for (const id of ownedCharacterIds) {
      if (!PAID_CHARACTER_IDS.includes(id)) continue;
      if (provisionedRef.current.has(id)) continue;   // already handled this session
      if (pakProgress[id] != null) continue;          // a download is in flight
      provisionedRef.current.add(id);
      // Present = staged on disk OR baked into the build (UE reports baked paid
      // chunks via installedCharacterIds — the case on Windows chunked builds).
      // Same rule the + menu's readiness check uses. A truly-absent pak
      // downloads; a staged pak whose version DRIFTED from the manifest (a newer
      // pak was cooked) re-downloads; an up-to-date or baked-in one just gets
      // its voice ensured. Baked-in paks are never in staleInstalledIds (that
      // set is staged-only), so they refresh via the UE update, not here.
      const present = localInstalledIds.includes(id) || (installedCharacterIds?.includes(id) ?? false);
      const needsPak = !present || staleInstalledIds.includes(id);
      if (needsPak) {
        void handleDownloadPak(id);                   // pak + mount + voice
      } else {
        void ensureCharacterVoices(id);               // pak current, ensure voice
      }
    }
  }, [authToken, ownedCharacterIds, installedCharacterIds, localInstalledIds, staleInstalledIds, pakProgress, handleDownloadPak, ensureCharacterVoices]);

  // Owned paid characters still being fetched at startup (pak missing, or a
  // drifted staged version being refreshed). Drives the non-blocking "preparing
  // your characters" status so provisioning reads as a deliberate init step,
  // not a silent mid-session background fetch.
  const provisioningIds = useMemo(
    () => (ownedCharacterIds ?? []).filter(
      (id) => PAID_CHARACTER_IDS.includes(id)
        && ((!localInstalledIds.includes(id) && !(installedCharacterIds?.includes(id) ?? false))
            || staleInstalledIds.includes(id)),  // missing, or refreshing a drifted pak
    ),
    [ownedCharacterIds, localInstalledIds, installedCharacterIds, staleInstalledIds],
  );

  // Track whether the AI is currently producing audible output. Voice
  // mode uses this to gate VAD and to detect barge-in.
  const isAISpeakingRef = useRef(false);

  // Absolute deadline (performance.now() ms) through which the AI is
  // considered to still be speaking. The boolean above is a coarse flag
  // set at dispatch; this is the part that actually has to be right,
  // because everything the mic hears before it is the avatar, not the
  // user.
  //
  // Why a deadline instead of the single setTimeout this used to have:
  // that timer was sized from `result.duration ?? 4` / `total_duration
  // ?? 4000`. On any reply where soul reported no duration the gate
  // closed after 4 s while the avatar kept talking, and every remaining
  // word was transcribed and sent back as a user prompt. A deadline that
  // each dispatched chunk pushes forward by its OWN duration can't drift
  // that way: it always covers the audio actually scheduled.
  const aiSpeakingUntilRef = useRef(0);

  /** Hold the AI-speaking gate open for at least `ms` more. Monotonic —
   *  never brings the deadline in, so an early/short chunk can't reopen
   *  the mic while a later chunk is still queued to play. */
  const holdAISpeaking = useCallback((ms: number) => {
    if (!(ms > 0)) return;
    const until = performance.now() + ms;
    if (until > aiSpeakingUntilRef.current) aiSpeakingUntilRef.current = until;
    isAISpeakingRef.current = true;
  }, []);

  /** Close the gate — but only if the audio we scheduled has actually
   *  finished. A backstop timer sized from an early estimate must never
   *  win over chunks that later extended the deadline; if it fires too
   *  soon it re-arms itself for the remaining time instead of opening
   *  the mic into the middle of a reply. */
  const releaseAISpeaking = useCallback(() => {
    const remaining = aiSpeakingUntilRef.current - performance.now();
    if (remaining > 0) {
      window.setTimeout(() => releaseAISpeaking(), Math.ceil(remaining));
      return;
    }
    isAISpeakingRef.current = false;
    aiSpeakingUntilRef.current = 0;
    notifyAIFinishedRef.current();
  }, []);

  /** Close the gate NOW, deadline and all. For paths where the audio is
   *  known not to be playing: aborted stream, provider error, user
   *  cancel. Unlike releaseAISpeaking this must not wait, or a failed
   *  turn would keep the mic shut for the duration of a reply that is
   *  never going to be spoken. */
  const forceReleaseAISpeaking = useCallback(() => {
    isAISpeakingRef.current = false;
    aiSpeakingUntilRef.current = 0;
    clearTranscript();   // the rest of the reply is not going to be spoken
    presenceReplyStarted();   // and no thinking sound for it either
  }, []);

  /** How long until what she is saying now (a filler, the small model's "let me check", a narration, a streamed
   *  sentence) has finished: the next reply in the same turn waits this long instead of cutting her off mid-sentence.
   *  A new turn from the user resets the deadline first (forceReleaseAISpeaking at send), so that still interrupts. */
  const speechWaitMs = useCallback(
    () => Math.max(presenceBusyMs(), aiSpeakingUntilRef.current - performance.now(), 0), []);

  // Forward declaration for cross-references between voice and chat.
  const notifyAIFinishedRef = useRef<() => void>(() => {});

  // Streaming Moonshine transcriber. One instance for the whole app;
  // both push-to-talk (spacebar) and continuous voice mode (button)
  // drive the same low-level transcriber. They're mutually exclusive
  //, only one mode can be active at a time, enforced by the start
  // calls below.
  const streaming = useStreamingTranscriber();

  // Ref to the InputBar's imperative handle, used to drop the final
  // text from a push-to-talk session into the textarea so the user
  // can review and edit before sending.
  const inputBarRef = useRef<InputBarHandle | null>(null);

  // A news article staged from the News glance's Summarize: a chip above
  // the input bar, its text read through soul the moment it is staged so
  // it is usually ready by the time the user sends. `read` stays undefined
  // while that read is in flight; null means it failed (headline only).
  // One article at a time; staging another replaces it.
  const [attachedArticle, setAttachedArticle] = useState<{
    key: number; article: NewsArticle; read?: ArticleRead | null;
  } | null>(null);
  const attachedArticleRef = useRef(attachedArticle);
  attachedArticleRef.current = attachedArticle;
  const articleReadRef = useRef<Promise<ArticleRead | null> | null>(null);
  const handleSummarizeArticle = useCallback((article: NewsArticle) => {
    const key = Date.now();
    setAttachedArticle({ key, article });
    const read = readArticle(article.url).then((r) => {
      setAttachedArticle((cur) => (cur && cur.key === key ? { ...cur, read: r } : cur));
      return r;
    });
    articleReadRef.current = read;
    inputBarRef.current?.focus();
  }, []);

  // Push-to-talk state. Distinct from `streaming.isActive` because
  // the continuous voice button also flips streaming.isActive on,
  // and we only want the spacebar release to inject text into the
  // textarea (continuous mode auto-sends instead).
  const pushHeldRef = useRef(false);
  // Snapshot of the textarea's content at the moment voice activated.
  // Every streaming partial overwrites the textarea with
  //   `voiceBaselineRef.current + sep + committed + tentative`
  // so the unified surface always shows: existing-typed-text + the
  // currently-streaming voice text. On finalize/stop, baseline is
  // promoted to the new total so a subsequent activation appends
  // cleanly past the just-finalized text.
  const voiceBaselineRef = useRef<string>('');

  // Holds the currently-running escalation poll interval (if any) so we
  // can clear it from anywhere, useEffect cleanup, escalation done, etc.
  const escalationIntervalRef = useRef<number | null>(null);

  // Streaming Kokoro chat state. AbortController cancels an in-flight
  // /chat_stream_audio fetch on barge-in / new turn; the timeout set
  // tracks every scheduled chunk dispatch so we can yank them all when
  // the user interrupts before they've played. Both get drained at the
  // top of every handleSendMessage call.
  const streamAbortRef = useRef<AbortController | null>(null);
  /** Bumped on every send; a reply's cleanup only touches shared state if it is still the latest turn. */
  const sendGenRef = useRef(0);
  const pendingChunkTimeoutsRef = useRef<Set<number>>(new Set());

  // Cancel any in-flight stream + drop pending chunk dispatches. Called
  // on barge-in and at the top of each new send so an old reply can't
  // leak descriptors into a fresh turn.
  const cancelActiveStream = useCallback(() => {
    if (streamAbortRef.current) {
      try { streamAbortRef.current.abort(); } catch { /* already aborted */ }
      streamAbortRef.current = null;
    }
    pendingChunkTimeoutsRef.current.forEach((tid) => {
      window.clearTimeout(tid);
    });
    pendingChunkTimeoutsRef.current.clear();
  }, []);

  /** Is she saying something right now (a reply, a filler, a narration)? */
  const herVoiceBusy = useCallback(() =>
    isAISpeakingRef.current || performance.now() < aiSpeakingUntilRef.current || presenceBusyMs() > 0, []);

  /** Stop her mid-sentence (2026-12-03): no more reply chunks, the engine drops what it has queued and fades her voice
   *  out while the face eases to idle (soul /speech/interrupt), and the mic gate opens. Before this a new turn only
   *  queued behind the old reply, so she always finished talking first. Used for voice barge-in and typed sends. */
  const interruptHer = useCallback((why: string) => {
    cancelActiveStream();
    forceReleaseAISpeaking();
    presenceInterrupted();
    void fetch(`${getSoulBaseUrl()}/speech/interrupt`, { method: 'POST', keepalive: true }).catch(() => { /* soul down */ });
    console.info(`[voice] interrupted her (${why})`);
  }, [cancelActiveStream, forceReleaseAISpeaking]);

  // Graceful interruption state.
  // ----------------------------------------------------------------------
  // `lastResponseRef` always reflects the most recent AI response text so
  // we can pass it as context if the user barges in mid-sentence.
  //
  // `pendingInterruptedRef` holds the response text captured AT THE MOMENT
  // of barge-in. It's threaded into the next chat's system_extension so
  // the LLM knows what it was saying when it got cut off and can adapt
  // (don't repeat info already shared, react to the user's new question).
  //
  // `bargeInResumeTimerRef` is the false-alarm timer: if barge-in fires
  // but no transcription comes back within ~1.5s (e.g. it was a cough,
  // background noise, or the mic picked up the AI's own voice), we
  // un-mute playback and let the AI keep going where it left off.
  const lastResponseRef = useRef<string>('');
  const pendingInterruptedRef = useRef<string | null>(null);
  const bargeInResumeTimerRef = useRef<number | null>(null);

  function clearBargeInTimer() {
    if (bargeInResumeTimerRef.current !== null) {
      window.clearTimeout(bargeInResumeTimerRef.current);
      bargeInResumeTimerRef.current = null;
    }
  }

  /** Drive UE for one chat result: face/mood/audio descriptor, optional
   *  animation action (kiss/dance/hello), reminder-panel refresh, and
   *  the speaking-finished timer for the voice barge-in gate. Used both
   *  for the primary /chat response AND for each polled escalation step. */
  // Set below (near applyCamera); called when a big body animation fires so the
  // camera briefly pulls back to reveal it. A ref so the earlier chat callbacks
  // can reach the later-defined camera helper.
  const triggerActionCameraRef = useRef<((actionName?: string) => void) | null>(null);
  const dispatchChatResult = useCallback((result: SoulChatResult) => {
    // Whatever she is saying finishes first (a filler, the small model's line, a narration); this reply's voice waits.
    const waitMs = speechWaitMs();
    if (import.meta.env.DEV && waitMs > 0) console.debug(`[speech] reply waits ${Math.round(waitMs)} ms for her current line`);
    presenceReplyStarted();
    let addedTurn: Turn | null = null;
    if (result.response) {
      // memory.add returns the created Turn (with its generated ts)
      // so callers can correlate side-data (e.g. tools-used labels)
      // with the assistant turn that just landed. Web citations from
      // an escalation web_search ride along on `result.web_sources`
      //, attach them to this turn so the chat pane can render
      // attribution chips. Sources never go back to the LLM (memory's
      // getHistory strips them).
      const rawSources = (result as { web_sources?: unknown }).web_sources;
      const sources = Array.isArray(rawSources)
        ? (rawSources as Array<{ uri?: unknown; title?: unknown }>)
            .filter(s => typeof s?.uri === 'string' && (s.uri as string).length > 0)
            .map(s => ({
              uri: s.uri as string,
              title: typeof s.title === 'string' && s.title ? (s.title as string) : (s.uri as string),
            }))
        : undefined;
      addedTurn = memory.add('assistant', result.response, sources);
      // Cache the latest response so a barge-in can pass it as
      // "what I was just saying" context to the LLM.
      lastResponseRef.current = result.response;
    }

    const action = result.action;
    const actionName = action?.name;
    const isAnimAction = actionName === 'give_a_kiss'
      || actionName === 'do_dance'
      || actionName === 'say_hello'
      || actionName === 'react_as_star_wars_fan'
      || actionName === 'celebrate';

    const emitToUE = () => {
    // Transcript: the words appear in time with the voice.
    if (result.response) speakReply(result.response, (result as { duration?: number }).duration);
    if (pixelStreaming) {
      pixelStreaming.emitUIInteraction({
        EventType: 'respond_with_mood_server',
        JobId: result.id,
        Mood: result.mood,
        Response: toBase64(result.response),
        Behavior: result.behavior ?? '',
        Timestamp: new Date().toISOString(),
      });

      // Escalation results are enqueued by soul with broadcast=False
      // (the historic poll-emit-broadcast double-play guard), so the
      // renderer is the authority on when UE fetches + plays each
      // chunk. After the mood/text descriptor is in UE's hands, fire
      // POST /broadcast/{id} to push the /ws "job" event UE needs to
      // pull /result/{id} and play audio. Without this, the final
      // agentic answer appeared as text but the avatar stayed silent
      // (bug observed 2026-05-27: "what is the weather" escalates,
      // transition reply is voiced, real answer is text-only).
      //
      // For non-escalation `/chat` results soul already broadcast at
      // synthesis time, the second broadcast is a no-op JobId dedupe
      // on UE's side, so safe to fire unconditionally.
      if (result.id) {
        void fetch(`${getSoulBaseUrl()}/broadcast/${result.id}`, {
          method: 'POST',
        }).catch((err) => {
          console.warn('[chat] /broadcast ping failed', err);
        });
      }

      if (isAnimAction && action) {
        dispatchActionToUE(pixelStreaming, action, result.response);
        triggerActionCameraRef.current?.(action.name);
      }
      if (pixelStreaming) {
        dispatchBodyToUE(pixelStreaming, result.body);
      }
    }
    };
    if (waitMs > 0) window.setTimeout(emitToUE, waitMs);
    else emitToUE();

    if (action && isReminderAction(action.name)) {
      setRefreshKey(k => k + 1);
    }
    // Escalation results carry an `escalation_id` (soul sets it on the
    // final dict). The agentic loop may have written reminders via the
    // bridged MCP tools, in which case the reminder action never lands
    // in `action` (the final answer's `action` is None for plain-text
    // replies). Bump refreshKey unconditionally on any escalation
    // result so the reminders panel, stocks/news/weather widgets, etc.
    // re-fetch their state once the loop wraps up. Bug observed
    // 2026-05-27: claude-code agentic created a reminder for "check in
    // with Scholar" via mcp__unclaw__create_event_reminder, the row was
    // written to soul's store but the UI never refreshed.
    if ((result as { escalation_id?: string }).escalation_id) {
      setRefreshKey(k => k + 1);
    }

    // Hold the gate for the reply's real audio length. The `?? 4` here
    // used to be the whole story: on a reply soul reported no duration
    // for, the mic reopened after 4 s and transcribed the rest of the
    // avatar. Now the fallback is only the FLOOR — holdAISpeaking is
    // monotonic, so a later, better estimate can still extend it, and
    // releaseAISpeaking below refuses to close early.
    const speakSec = (result as { duration?: number }).duration ?? 4;
    holdAISpeaking(waitMs + speakSec * 1000 + 300);
    window.setTimeout(() => {
      releaseAISpeaking();
    }, waitMs + Math.round(speakSec * 1000) + 300);
    return addedTurn;
  }, [pixelStreaming, memory, holdAISpeaking, releaseAISpeaking]);

  /** Dispatch ONE streaming chunk to UE. Mirrors the descriptor shape
   *  dispatchChatResult sends but skips memory + the speak-finished
   *  timer, those happen once per stream (memory on first chunk, timer
   *  on the final-chunk total_duration). Action animations are also
   *  scoped to chunk 0 since soul only attaches `action` there.
   *
   *  Also fires POST /broadcast/{id} so the soul portal HTML's /ws
   *  subscriber updates the curves + audio waveform display in
   *  lockstep with playback. Soul stages chunks with broadcast=False
   *  to keep UE from auto-fetching at synthesis rate; the renderer is
   *  the authority on when each chunk plays. */
  const dispatchChatChunk = useCallback((chunk: SoulChatChunk) => {
    presenceReplyStarted();
    if (!pixelStreaming) return;
    // This chunk's audio starts playing about now and runs for its own
    // duration. Push the mic gate past it (plus a margin for the WebRTC
    // hop and speaker decay) so the avatar's voice is never treated as
    // the user's. Extending per chunk is what makes the gate track the
    // real reply length instead of a single up-front estimate.
    if (typeof chunk.duration === 'number' && chunk.duration > 0) {
      holdAISpeaking(chunk.duration * 1000 + 300);
    }
    // Right-side transcript: this chunk's words appear as it plays (the silent expression beat has none).
    if (!chunk.beat) speakChunk(chunk.response, chunk.duration);
    pixelStreaming.emitUIInteraction({
      EventType: 'respond_with_mood_server',
      JobId: chunk.id,
      Mood: chunk.mood,
      // The mirror text descriptor uses the FULL response on every
      // chunk (soul fills it in identically). Renderer-side memory is
      // updated once outside this helper.
      Response: toBase64(chunk.response),
      Behavior: chunk.behavior ?? '',
      Timestamp: new Date().toISOString(),
    });
    // Fire the portal's WS broadcast so its curves/waveform display
    // tracks playback. Best-effort, failure is logged, never thrown,
    // so a flaky portal subscriber never breaks the chat path.
    if (chunk.id) {
      void fetch(`${getSoulBaseUrl()}/broadcast/${chunk.id}`, {
        method: 'POST',
      }).catch((err) => {
        console.warn('[chat] /broadcast ping failed', err);
      });
    }
    if (chunk.chunk_idx === 0 && chunk.action) {
      const action = chunk.action;
      const isAnim = action.name === 'give_a_kiss'
        || action.name === 'do_dance'
        || action.name === 'say_hello'
        || action.name === 'react_as_star_wars_fan'
        || action.name === 'celebrate';
      if (isAnim) {
        dispatchActionToUE(pixelStreaming, action, chunk.response);
        triggerActionCameraRef.current?.(action.name);
      }
      if (isReminderAction(action.name)) {
        setRefreshKey(k => k + 1);
      }
    }
    if (chunk.chunk_idx === 0 && pixelStreaming) {
      dispatchBodyToUE(pixelStreaming, chunk.body);
    }
  }, [pixelStreaming, holdAISpeaking]);

  /** Start a 1.2s poll loop against /escalation/{id}/next. Each polled
   *  result is dispatched through the same UE pipeline a primary /chat
   *  result uses. Stops when the server says no more work AND the queue
   *  is drained. The polling rate is conservative: gpt-5.4-mini + browser
   *  tools have multi-second loops and there's nothing to gain by
   *  hammering the endpoint faster. */
  const startEscalationPolling = useCallback((jobId: string) => {
    // Clear any previous interval, defensive, e.g. if two escalations
    // overlapped (shouldn't happen but isSending isn't bulletproof).
    if (escalationIntervalRef.current !== null) {
      window.clearInterval(escalationIntervalRef.current);
      escalationIntervalRef.current = null;
    }
    setEscalating(true);
    statusIdRef.current += 1;
    setStatusHistory([{ id: statusIdRef.current, text: 'thinking' }]);
    // Seed the timeline with a "thinking" tool event so the user
    // sees the model's first beat of activity in the chat stack.
    toolEventIdRef.current += 1;
    setToolEvents((prev) => [...prev, {
      id: toolEventIdRef.current,
      ts: Date.now(),
      label: 'thinking',
    }]);
    lastToolLabelRef.current = 'thinking';

    const stop = () => {
      if (escalationIntervalRef.current !== null) {
        window.clearInterval(escalationIntervalRef.current);
        escalationIntervalRef.current = null;
      }
      setEscalating(false);
      setStatusHistory([]);
      // Tool events are KEPT, they're now part of the conversation
      // history at the timestamps they happened, interleaved with
      // user/assistant turns by the chat pane.
    };

    const pushStatus = (text: string) => {
      // Dedupe consecutive identical labels, a tool emitting the
      // same status twice in a row shouldn't render twice.
      if (lastToolLabelRef.current === text) {
        // Still update the floating-pill stack since it has its own
        // "newest only" behavior.
        setStatusHistory(prev => {
          if (prev.length > 0 && prev[prev.length - 1].text === text) return prev;
          statusIdRef.current += 1;
          const next = [...prev, { id: statusIdRef.current, text }];
          return next.slice(-2);
        });
        return;
      }
      lastToolLabelRef.current = text;
      // Append to the unified timeline so the chat pane can render
      // the tool as its own row at this moment in the conversation.
      toolEventIdRef.current += 1;
      setToolEvents((prev) => [...prev, {
        id: toolEventIdRef.current,
        ts: Date.now(),
        label: text,
      }]);
      setStatusHistory(prev => {
        if (prev.length > 0 && prev[prev.length - 1].text === text) return prev;
        statusIdRef.current += 1;
        const next = [...prev, { id: statusIdRef.current, text }];
        return next.slice(-2);
      });
    };

    let inFlight = false;
    let misses = 0;
    const tick = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const step = await pollNextEscalation(jobId);
        if (step === 'gone') {
          // Soul no longer knows this job (purged after TTL, or soul
          // restarted). Final: stop polling instead of hammering a dead id.
          stop();
          setPipelineError('Lost contact with the task mid-way. Ask again and I will pick it up.');
          return;
        }
        if (!step) {
          // Transient network error: the next tick retries. After a run of
          // them soul is gone or unreachable; stop, or the thinking pill and
          // the idle gate stay stuck until the next send.
          misses += 1;
          if (misses >= 10) {
            stop();
            setPipelineError('Lost contact with soul while working on that.');
          }
          return;
        }
        misses = 0;
        if (step.status) {
          pushStatus(step.status);
        }
        if (step.result) {
          const addedTurn = dispatchChatResult(step.result);
          // Snapshot pending tools onto the FINAL assistant turn that
          // closes this escalation. Narration turns mid-flight don't
          // get the snapshot, they're just the model's progress
          // updates, not the resolved answer. The "final" trigger:
          // server says no more results queued (`!step.more`).
          // Tool events are already in the timeline at their original
          // timestamps; nothing to migrate when the final lands.
          // NOTE: don't reset lastToolLabelRef here, the soul polling
          // queue can drain a trailing duplicate status AFTER the
          // final result (different items on different ticks). With
          // the ref reset, that duplicate bypasses the dedup and
          // shows up as a second identical tool row. The next
          // escalation's startEscalationPolling seeds the ref to
          // 'thinking' anyway, so there's no need to clear it now.
        }
        if (!step.more && !step.result) {
          stop();
        }
      } finally {
        inFlight = false;
      }
    };
    // First tick right away so the user doesn't wait the full interval
    // for whatever might already be queued.
    void tick();
    escalationIntervalRef.current = window.setInterval(() => {
      void tick();
    }, 1200);
  }, [dispatchChatResult]);

  // Tidy up the polling interval when App unmounts, orphaned intervals
  // would keep firing fetches against a dead server.
  useEffect(() => () => {
    if (escalationIntervalRef.current !== null) {
      window.clearInterval(escalationIntervalRef.current);
      escalationIntervalRef.current = null;
    }
  }, []);

  // Subscribe to screenshots captured via the Ctrl+Shift+G global
  // shortcut (or a manual trigger). The captured PNG sits as a pending
  // attachment until the user sends their next message, which carries
  // it to soul and routes the request to the vision-capable escalation
  // model.
  //
  // After staging the image we also focus the input bar so the user
  // can immediately type a prompt about the screenshot. The window
  // itself is already pulled to front by main.ts (mainWindow.show +
  // focus); this completes the gesture by landing the caret in the
  // textarea. requestAnimationFrame defers one tick so React has
  // committed the re-render with the new chip before the focus call.
  useEffect(() => {
    if (!window.electronAPI?.onScreenshotCaptured) return;
    return window.electronAPI.onScreenshotCaptured((payload) => {
      screenshotIdRef.current += 1;
      setAttachedImages((prev) => [...prev, {
        id: screenshotIdRef.current,
        base64: payload.base64,
        width: payload.width,
        height: payload.height,
      }]);
      requestAnimationFrame(() => {
        inputBarRef.current?.focus();
      });
    });
  }, []);


  // Same staging as Ctrl+Shift+G screenshots, but for clipboard paste
  // inside the input bar. InputBar normalizes the image to PNG before
  // it reaches us, so this handler can just push and forget.
  const handlePasteImage = useCallback(
    (img: { base64: string; width: number; height: number }) => {
      screenshotIdRef.current += 1;
      setAttachedImages((prev) => [...prev, {
        id: screenshotIdRef.current,
        base64: img.base64,
        width: img.width,
        height: img.height,
      }]);
    },
    [],
  );

  // File-picker attach (Plus button on the input bar). InputBar
  // normalizes via canvas before calling us, same shape as paste.
  // Supports multiple files at once.
  const handleAttachImages = useCallback(
    (imgs: Array<{ base64: string; width: number; height: number }>) => {
      if (imgs.length === 0) return;
      setAttachedImages((prev) => [
        ...prev,
        ...imgs.map((img) => {
          screenshotIdRef.current += 1;
          return {
            id: screenshotIdRef.current,
            base64: img.base64,
            width: img.width,
            height: img.height,
          };
        }),
      ]);
    },
    [],
  );

  // /express slash command, fires a Text2Face-only probe with the
  // emotion as the mood prompt. Bypasses LLM, TTS, and LipSync; UE
  // just plays the resulting face animation. We emit the same
  // respond_with_mood_server UE event the regular chat path uses
  // (UE polls /result/{id} for the arkit_raw) but with an empty
  // Response field since there's no speech to attribute to anyone,
  // and we DON'T add anything to chat memory because /express is a
  // probe, not a conversation turn.
  const handleExpress = useCallback(async (emotion: string) => {
    if (!pixelStreaming) return;
    try {
      const result = await expressFace(emotion);
      pixelStreaming.emitUIInteraction({
        EventType: 'respond_with_mood_server',
        JobId: result.id,
        Mood: result.mood,
        Response: toBase64(''),
        Behavior: result.behavior ?? '',
        Timestamp: new Date().toISOString(),
      });
      // Gate /idle while the face plays, same pattern as the chat
      // result path.
      const speakSec = result.duration ?? 3;
      holdAISpeaking(speakSec * 1000 + 300);
      window.setTimeout(() => {
        releaseAISpeaking();
      }, Math.round(speakSec * 1000) + 300);
    } catch (err) {
      console.warn('[express] failed', err);
    }
  }, [pixelStreaming]);

  const handleSendMessage = useCallback(async (message: string) => {
    // A reply still being generated used to block every new message (typed Enter did nothing, a spoken turn was
    // dropped). A streamed reply can be cancelled, so a new message now replaces it; the turn counter keeps the old
    // reply's cleanup from touching the new turn. Non-streamed replies (images, escalation) still block.
    if (isSending && !streamAbortRef.current) return;
    const sendGen = ++sendGenRef.current;

    // Allow image-only sends: the user can stage one or more
    // screenshots and hit Enter with no text. Soul fills in a generic
    // "What is shown in this screenshot?" prompt on its end.
    let trimmed = message.trim();
    let pendingImages = attachedImages;
    // A staged news article is a valid send on its own: an empty box
    // means "summarize it".
    const stagedArticle = attachedArticleRef.current;
    if (!trimmed && pendingImages.length === 0 && !stagedArticle) return;

    // Video call mode: one live camera frame rides along with this turn. It
    // never touches `attachedImages` (no chip, nothing to clear) and only
    // counts as the "camera-only" case when the user attached nothing else,
    // which is what lets the turn keep the streaming TTS path below.
    let cameraFrameOnly = false;
    if (videoCallRef.current && videoCallAvailableRef.current) {
      const frame = await camera.captureFrame();
      if (frame) {
        cameraFrameOnly = pendingImages.length === 0;
        pendingImages = [...pendingImages, { id: -1, ...frame }];
      }
    }

    // NOTE: the per-message claw is awarded on SUCCESS only, down in the chat
    // result handlers (awardClawForInteraction). Awarding here at send time
    // credited a claw even when the turn failed (bad key, missing model), which
    // let a user farm claws with an invalid key. See the success paths below.

    // Interrupt any in-flight escalation BEFORE sending the new
    // message. Stops the polling loop and clears the status pill.
    // The actual audio cutoff happens on the UE side: as soon as
    // soul stops sending fresh ARKit curves (because we cancelled
    // the escalation server-side and the new response will replace
    // the playback descriptor anyway), UE's lipsync component runs
    // out of frames and the speech ends.
    if (escalationIntervalRef.current !== null) {
      window.clearInterval(escalationIntervalRef.current);
      escalationIntervalRef.current = null;
    }
    // Same idea for the streaming Kokoro path: kill any in-flight
    // stream + drop any chunk dispatches still queued for the future.
    // If she is still talking, cut her off now (her reply would otherwise play out before this one).
    if (herVoiceBusy()) {
      if (pendingInterruptedRef.current === null) pendingInterruptedRef.current = lastResponseRef.current || null;
      interruptHer('new message');
    }
    cancelActiveStream();
    setEscalating(false);
    setStatusHistory([]);
    // Reset the dedupe ref. Tool events that already landed in the
    // timeline stay there at their original timestamps; cancelling
    // an escalation mid-flight just means the answer never arrives,
    // not that the visible activity should be erased.
    lastToolLabelRef.current = '';
    forceReleaseAISpeaking();

    // If a barge-in fired and resulted in this send, un-mute audio
    // (it was muted when barge-in started) and cancel the false-
    // alarm "resume" timer. The interrupted text below will be
    // threaded into the LLM's system extension so it can adapt.
    clearBargeInTimer();
    const interruptedText = pendingInterruptedRef.current;
    pendingInterruptedRef.current = null;
    // NOTE deliberately no video unmute here: on the desktop, stream audio
    // is ALWAYS silent (UE plays the voice locally; usePixelStreaming's
    // media guard enforces it). The old per-send unmute fought that guard
    // once a turn and violated the single-audio-source invariant for up to
    // a second each send.

    setIsSending(true);
    isAISpeakingRef.current = true;
    clearTranscript();   // a new turn: the previous reply's transcript goes
    presenceArmThinking(message);   // she looks away to think, sometimes says a filler (voice/presence.ts)

    // Record the user turn, with any staged screenshots so the chat
    // pane renders them in-bubble. Image-only sends (no text) still
    // create a turn now; `add` allows an empty-content turn when it
    // carries images.
    // The staged article rides on the user turn (useChatMemory expands it
    // into the history the model reads, for this turn and follow-ups).
    // Its read started when it was staged; wait for one still in flight
    // (a bot-walled site goes through soul's reader proxy, several seconds),
    // else send the headline alone.
    let turnArticle: { title: string; source: string; url: string; text?: string } | undefined;
    if (stagedArticle) {
      const read = stagedArticle.read !== undefined
        ? stagedArticle.read
        : await Promise.race([
            articleReadRef.current ?? Promise.resolve(null),
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 15000)),
          ]);
      turnArticle = {
        title: stagedArticle.article.title,
        source: stagedArticle.article.source,
        url: read?.resolved_url || stagedArticle.article.url,
        ...(read?.text ? { text: read.text.slice(0, 12000) } : {}),
      };
      setAttachedArticle(null);
      articleReadRef.current = null;
      if (!trimmed) trimmed = 'Summarize this article.';
    }
    const pendingImageB64 = pendingImages.map((img) => img.base64);
    // The transcript keeps what the user attached, never the live camera
    // frame: a 640 px PNG per spoken sentence would bloat chat memory and
    // show up as a "photo you sent" in the chat pane.
    const userImageB64 = attachedImages.map((img) => img.base64);
    if (trimmed || pendingImageB64.length > 0) {
      memory.add(
        'user',
        trimmed,
        undefined,
        userImageB64.length > 0 ? userImageB64 : undefined,
        turnArticle,
      );
    }
    const history = memory.getHistory();
    // A shared article rides in the message itself, not only in the history
    // copy of this turn: soul's Claude Code path sends `history` only when
    // it opens a fresh session, so on a warm one the article would never
    // reach the model (it answered about its working folder instead).
    // The turn's own history entry drops back to the plain question so the
    // article is not sent twice; follow-ups still see it, from the session
    // (warm) or from the expanded history (fresh).
    const outgoing = turnArticle ? `${articleForModel(turnArticle)}\n\n${trimmed}` : trimmed;
    if (turnArticle && history.length > 0) {
      history[history.length - 1] = { role: 'user', content: trimmed };
    }

    // Snapshot the screenshot stack at send time and immediately
    // clear so the user can start staging the next batch without
    // waiting for this round to finish.
    if (pendingImages.length > 0) setAttachedImages([]);

    // When the user interrupts mid-response, give the LLM the text it
    // was saying so it can adapt, don't repeat info, treat the user's
    // input as a follow-up/correction. Composed AFTER the persona
    // prompt so the persona voice still leads.
    const systemExt = interruptedText
      ? `${persona.prompt}\n\n[INTERRUPTION CONTEXT] You were just speaking when the user interrupted you. The text you were in the middle of saying was: "${interruptedText.slice(0, 600)}". The user may have only heard part of it. Respond to what they're saying NOW. Don't simply repeat what you already said. If their new message is a follow-up question, a correction, or a tangent, address it directly and naturally.`
      : persona.prompt;

    // Streaming Kokoro path: when the user picked Kokoro local AND
    // there are no images attached (escalation handles vision; soul's
    // streaming endpoint doesn't), drive a chunked /chat_stream_audio.
    // Each chunk is scheduled to dispatch to UE based on cumulative
    // audio duration so playback is gapless even when chunks arrive
    // in bursts (and well before the full reply has been synthesized).
    let useStreaming = false;
    // Silence inserted between streamed sentence chunks. The UE face plugin now
    // holds the speaking pose across chunks (start/endUtterance + IsSpeaking), so
    // supertonic dispatches nearly back-to-back for continuous playback; Kokoro
    // keeps its longer sentence breath.
    let interChunkGapMs = 800;
    try {
      const keys = await fetchApiKeys();
      // Stream (per-sentence chunked TTS) for in-process kokoro-onnx (recommended
      // mode) and supertonic. Both ride soul's /chat_stream_audio and the UE
      // utterance latch, so the avatar starts speaking on the first sentence
      // instead of waiting for the whole reply. Custom Kokoro endpoints,
      // ElevenLabs, and image-bearing turns (escalation) stay on /chat.
      // Chatterbox (2026-09-15) streams too: its runtime emits clean
      // per-sentence chunks like supertonic, and one-shot /chat made the
      // user wait for the whole reply's synthesis before the first word.
      // ElevenLabs (2026-12-02): soul requests it sentence by sentence (providers/tts/elevenlabs.py), so it streams
      // the same way; she starts after the first sentence (~0.5 s) instead of the whole reply.
      const localStreamingTts =
        (keys.tts_provider === 'kokoro' && keys.kokoro_mode === 'recommended') ||
        keys.tts_provider === 'supertonic' ||
        keys.tts_provider === 'chatterbox' ||
        keys.tts_provider === 'elevenlabs';
      if (localStreamingTts) {
        // A lone camera frame streams too: soul's streaming endpoint hands
        // images to the (vision-capable) chat model exactly like /chat.
        useStreaming = pendingImages.length === 0 || cameraFrameOnly;
        interChunkGapMs = keys.tts_provider === 'kokoro' ? 800 : 60;
      }
    } catch { /* fall through to non-streaming */ }

    if (useStreaming) {
      const ac = new AbortController();
      streamAbortRef.current = ac;
      let firstChunkArrivedAt = 0;
      let memoryAdded = false;
      let totalDuration = 0;
      let totalChunks = 0;
      let escalationFallback: SoulChatChunk | null = null;
      // Tells the UE face plugin "chunks are coming — stay in the speaking pose
      // and don't blank between them" until we send the matching endUtterance.
      // Only emitted once a real chunk actually arrives (an escalation-only
      // turn never opens an utterance). One-shot providers never enter this.
      let utteranceBegun = false;
      // endUtterance must reach UE AFTER the final chunk's PlayWithAudio (the data
      // channel is ordered), so the plugin winds down on real queue-drain instead
      // of a timer that can fire mid-reply and dip the face to idle. We close the
      // utterance from the final chunk's dispatch callback; the speakMs timer and
      // catch/finally are idempotent backstops. endUtteranceOnce guards re-entry.
      let utteranceEnded = false;
      let finalChunkIdx = -1;
      let lastSeenChunkIdx = -1;
      const endUtteranceOnce = () => {
        if (utteranceBegun && !utteranceEnded) {
          utteranceEnded = true;
          pixelStreaming?.emitUIInteraction({ EventType: 'endUtterance' });
        }
      };
      try {
        for await (const chunk of streamChatViaSoul(outgoing, {
          systemExtension: systemExt,
          voices: personaVoices,
          vibe: personaVibe,
          history,
          images: cameraFrameOnly ? pendingImages.map((img) => img.base64) : undefined,
          videoCall: cameraFrameOnly,
          signal: ac.signal,
        })) {
          if (chunk._escalation_request) {
            escalationFallback = chunk;
            continue;
          }
          if (chunk.is_final) {
            totalDuration = chunk.total_duration ?? totalDuration;
            totalChunks = chunk.n_chunks ?? totalChunks;
            // Index of the last content chunk, so its dispatch callback can close
            // the utterance the instant it ships (falls back to the highest idx
            // actually seen if n_chunks is absent).
            finalChunkIdx = (chunk.n_chunks ?? (lastSeenChunkIdx + 1)) - 1;
            continue;
          }
          // First non-final chunk anchors the timeline. Add memory
          // once with the FULL response text (soul ships it on every
          // chunk; we only stamp the assistant turn into our local
          // memory the first time so the chat pane doesn't get N
          // duplicated entries).
          const now = performance.now();
          lastSeenChunkIdx = Math.max(lastSeenChunkIdx, chunk.chunk_idx);
          if (firstChunkArrivedAt === 0) {
            // Whatever she is still saying finishes first: the sentence schedule starts after it.
            firstChunkArrivedAt = now + speechWaitMs();
            presenceReplyStarted();
            // Open the utterance the moment the first chunk lands, before it
            // dispatches, so the plugin is already holding when chunk 0 plays.
            if (!utteranceBegun) {
              pixelStreaming?.emitUIInteraction({ EventType: 'startUtterance' });
              utteranceBegun = true;
            }
          }
          if (!memoryAdded && chunk.response) {
            memory.add('assistant', chunk.response);
            lastResponseRef.current = chunk.response;
            memoryAdded = true;
          }
          // Schedule. Negative deltas (chunk arrived after its play
          // time) dispatch immediately, happens when synth is slower
          // than the audio it produced, i.e. the buffer is empty.
          // A small breath between chunks so sentence boundaries get natural
          // prosodic spacing instead of butting up against each other. Both
          // streamed engines split on sentence boundaries, so the gap lands on
          // a natural pause; supertonic uses a much shorter seam (see above).
          const playAt = firstChunkArrivedAt
            + ((chunk.start_offset_s ?? 0) * 1000)
            + (chunk.chunk_idx * interChunkGapMs);
          const delay = Math.max(0, playAt - now);
          const tid = window.setTimeout(() => {
            pendingChunkTimeoutsRef.current.delete(tid);
            dispatchChatChunk(chunk);
            // Final chunk just shipped — close the utterance right behind it. The
            // ordered data channel guarantees UE sees endUtterance after this
            // chunk's PlayWithAudio, so it winds down on real drain, never mid-reply.
            if (chunk.chunk_idx === finalChunkIdx) { endUtteranceOnce(); finishStream(); }
          }, delay);
          pendingChunkTimeoutsRef.current.add(tid);
        }
        // Stream done. If LLM picked escalation we fall back to
        // chatViaSoul (the streaming pipeline doesn't host the
        // escalation orchestrator yet).
        if (escalationFallback) {
          const fallback = await chatViaSoul(outgoing, {
            systemExtension: systemExt,
            voices: personaVoices,
            vibe: personaVibe,
            history,
            images: pendingImages.map((img) => img.base64),
            videoCall: cameraFrameOnly,
          });
          dispatchChatResult(fallback);
          if (fallback.escalation?.id) {
            startEscalationPolling(fallback.escalation.id);
          }
        } else {
          // Set the AI-speaking timer using the cumulative duration
          // reported on the final chunk PLUS the inter-chunk gaps the
          // scheduler inserted (n_chunks - 1 gaps). Must use the SAME
          // interChunkGapMs the scheduler used above, or the speaking
          // timer drifts from actual playback. Once it elapses the notify
          // hook fires and the voice agent can resume.
          const gapsMs = Math.max(0, totalChunks - 1) * interChunkGapMs;
          // Measured from the schedule's start, which a filler can push past now (presence.ts).
          const speakMs = Math.max(
            (totalDuration > 0 ? totalDuration * 1000 : 4000) + gapsMs,
            (firstChunkArrivedAt > 0 ? firstChunkArrivedAt - performance.now() : 0)
              + (totalDuration > 0 ? totalDuration * 1000 : 4000) + gapsMs,
          );
          // Floor only. Each dispatched chunk already pushed the gate past
          // its own audio, so if this cumulative estimate is short (the
          // 4000 fallback on a long reply, the case that leaked the whole
          // tail of the avatar into the transcriber) releaseAISpeaking
          // waits out the real deadline instead of opening the mic.
          holdAISpeaking(speakMs);
          const timerId = window.setTimeout(() => {
            pendingChunkTimeoutsRef.current.delete(timerId);
            // Backstop only: the final chunk's dispatch normally closes the
            // utterance already. This covers a missing is_final / dropped final
            // chunk so the plugin never holds the speaking pose. Idempotent.
            endUtteranceOnce();
            finishStream();
            releaseAISpeaking();
          }, Math.round(speakMs));
          pendingChunkTimeoutsRef.current.add(timerId);
        }
        // Successful interaction: a real reply streamed in (memoryAdded), or the
        // escalation fallback produced one. Inside the try so a throw above
        // (bad key / provider error) skips the award.
        if (memoryAdded || escalationFallback) awardClawForInteraction();
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          console.error('[chat] soul /chat_stream_audio failed:', err);
          setPipelineError(friendlyPipelineError(err));
        }
        // Balance any open utterance so the plugin doesn't hold the speaking
        // pose (the plugin also self-heals after MaxHoldSeconds, but be tidy).
        endUtteranceOnce();
        // Replaced by a newer message: that turn owns the speaking state now.
        if (sendGenRef.current === sendGen) forceReleaseAISpeaking();
      } finally {
        if (streamAbortRef.current === ac) streamAbortRef.current = null;
        if (sendGenRef.current === sendGen) setIsSending(false);
      }
      return;
    }

    try {
      const result = await chatViaSoul(outgoing, {
        systemExtension: systemExt,
        voices: personaVoices,
        vibe: personaVibe,
        history,
        images: pendingImages.map((img) => img.base64),
        videoCall: cameraFrameOnly,
      });

      dispatchChatResult(result);
      // Successful turn: credit the claw. chatViaSoul throws on a non-2xx
      // (bad key, missing model, provider error), so a failed turn never
      // reaches here and earns nothing.
      awardClawForInteraction();

      // 20b chose to escalate (or soul auto-routed to escalation
      // because we attached image(s)). The transition reply has
      // already been voiced via dispatchChatResult, now start
      // polling for narrations and the final response.
      if (result.escalation && result.escalation.id) {
        startEscalationPolling(result.escalation.id);
      }
    } catch (err) {
      console.error('[chat] soul /chat failed:', err);
      if ((err as { name?: string })?.name !== 'AbortError') {
        setPipelineError(friendlyPipelineError(err));
      }
      forceReleaseAISpeaking();
    } finally {
      if (sendGenRef.current === sendGen) setIsSending(false);
    }
  }, [camera.captureFrame, isSending, persona, personaVibe, memory, attachedImages, dispatchChatResult, dispatchChatChunk, startEscalationPolling, cancelActiveStream, awardClawForInteraction, holdAISpeaking, releaseAISpeaking, forceReleaseAISpeaking, herVoiceBusy, interruptHer]);

  // Slash-command animation dispatcher, hands a ready-to-go UE
  // descriptor to the dock so it can fire `/dance`, `/kiss`, `/hello`
  // without round-tripping through the LLM.
  const dispatchAnimation = useCallback((
    name: 'give_a_kiss' | 'do_dance' | 'say_hello' | 'react_as_star_wars_fan' | 'celebrate',
  ) => {
    if (!pixelStreaming) return;
    const eventType =
      name === 'do_dance' ? 'doDance' :
      name === 'react_as_star_wars_fan' ? 'doSWIdle' :
      name;
    pixelStreaming.emitUIInteraction({
      EventType: eventType,
      SendData: true,
      Response: '',
      Timestamp: new Date().toISOString(),
    });
    // Same reveal-then-return camera move as the chat-driven actions.
    triggerActionCameraRef.current?.(name);
  }, [pixelStreaming]);

  // Voice failures (mic permission, worklet, etc.) otherwise reject straight to
  // the console where no user ever sees them. Surface them as a dismissible
  // notice above the input bar; mic-permission ones offer a jump to Settings.
  const [voiceNotice, setVoiceNotice] = useState<
    { text: string; kind: 'mic' | 'camera' | 'camera-unasked' | 'generic' } | null
  >(null);
  const voiceNoticeTimer = useRef<number | null>(null);
  const showVoiceNotice = useCallback(
    (text: string, kind: 'mic' | 'camera' | 'camera-unasked' | 'generic') => {
      setVoiceNotice({ text, kind });
      if (voiceNoticeTimer.current) {
        window.clearTimeout(voiceNoticeTimer.current);
        voiceNoticeTimer.current = null;
      }
      // Mic notices are STICKY like the "set up your keys / model" warnings ,
      // they need a user action (grant access), so they stay until dismissed or
      // until voice actually starts (cleared by the effect below). Generic
      // hiccups self-clear.
      if (kind !== 'mic' && kind !== 'camera-unasked') {
        voiceNoticeTimer.current = window.setTimeout(() => setVoiceNotice(null), 6000);
      }
    },
    [],
  );
  showVoiceNoticeRef.current = showVoiceNotice;

  // Barge-in verdict inputs: the transcriber text when the candidate began (stale text from the last turn is not
  // evidence) and the current text, mirrored into a ref for the voice callbacks.
  const bargeBaselineRef = useRef('');
  const streamingTextRef = useRef('');

  const voice = useVoiceAgent({
    onTranscript: (text) => {
      // Her own listening sounds ("mm-hmm") picked up by the mic are not part of your turn.
      const trimmed = stripPresenceEcho(text.trim());
      if (!trimmed) return;

      // Echo guard. The timing gate can't be trusted: nothing observes
      // real playback (UE never reports back), and the barge-in detector
      // opens the gate mid-reply because the avatar's leaked voice IS
      // confident speech. So check content instead — we know exactly what
      // the avatar is saying, and a transcript made of its words is echo
      // no matter what the clock thinks.
      //
      // `pendingInterruptedRef` holds the reply text captured at barge-in;
      // `lastResponseRef` the most recent reply. Check both: the first
      // covers a barge-in-opened gate, the second a gate that closed early
      // on the 4 s fallback while the avatar was still talking.
      const aiSpeech = pendingInterruptedRef.current || lastResponseRef.current || '';
      const verdict = detectEcho(trimmed, aiSpeech);
      if (verdict.isEcho) {
        console.info(
          `[voice] dropped echo of the avatar (${verdict.reason}): "${trimmed}"`,
        );
        // False barge-in: the avatar interrupted itself. Clear the
        // pending-interrupt so the next real turn isn't told it cut off a
        // reply that in fact ran to completion. The gate is untouched —
        // barge-in no longer moves it, and its own timer still owns it.
        if (pendingInterruptedRef.current !== null) {
          pendingInterruptedRef.current = null;
          clearBargeInTimer();
        }
        streaming.reset();
        return;
      }

      // Mirror the PTT visual: drop the final transcription into the
      // textarea so the user briefly sees what was heard, then send.
      // The InputBar's send path will clear the textarea on its way
      // out (sets message to '' inside handleSend); for the voice
      // path we clear explicitly after dispatch so the next utterance
      // starts from an empty surface.
      inputBarRef.current?.setText(trimmed);
      void handleSendMessage(trimmed);
      // Race window between setText and the chat-firing reset is fine
      //, the user message lands in the chat pane immediately, so the
      // textarea content is just a momentary mirror anyway.
      window.setTimeout(() => {
        inputBarRef.current?.setText('');
        // Continuous mode keeps `voice.isListening` true between utterances, so
        // the transcriber still holds the just-finalized `committed` text until
        // the next startFeed. Reset it here or the setText effect above would
        // immediately re-populate the bar with the utterance we just sent.
        streaming.reset();
      }, 0);
    },
    // Gate is open while EITHER the coarse flag is set or the deadline
    // hasn't passed. The deadline is the reliable half; the flag covers
    // the window between deciding to speak and the first chunk arriving
    // with a real duration.
    isAISpeaking: () =>
      isAISpeakingRef.current || performance.now() < aiSpeakingUntilRef.current,
    // Continuous voice mode pipes through the same Moonshine streaming
    // transcriber as push-to-talk, so the input bar shows partial
    // words while the user speaks. VoiceController owns the mic + VAD;
    // it just routes the audio into `streaming` and reads the final
    // text from finalize() on endpoint detection.
    streaming: {
      startFeed: streaming.startFeed,
      pushFrame: streaming.pushFrame,
      finalize: streaming.finalize,
      stop: streaming.stop,
      checkTurn: streaming.checkTurn,
    },
    onBargeIn: () => {
      // Strong speech while she talks: the controller is transcribing it; the effect below decides from the words
      // whether it is the user cutting in (stop her, their turn) or her own voice in the mic (ignored).
      bargeBaselineRef.current = streamingTextRef.current;
    },
    onError: (msg) => {
      console.warn('[voice]', msg);
      const denied = /permission denied|notallowed|not-?allowed/i.test(msg);
      if (denied) {
        showVoiceNotice(
          'Microphone access is off, so voice mode can’t hear you.',
          'mic',
        );
      } else {
        showVoiceNotice('Voice mode hit a snag. Tap the mic to try again.', 'generic');
      }
    },
  });

  // Barge-in verdict (2026-12-03). While a candidate is being transcribed, it is the user cutting in when the words
  // are not hers (her own voice leaking into the mic transcribes as her reply) or include an interrupt word she did
  // not say. Then stop her and hand the turn over with everything heard so far; otherwise the controller drops it.
  useEffect(() => {
    const raw = `${streaming.committed} ${streaming.tentative}`.trim();
    streamingTextRef.current = raw;
    // Web renderer only for now: the native Unreal build needs the 2026-12-03 engine change to actually stop talking,
    // and opening the mic while her voice keeps playing would mix it into the user's turn.
    if (!BARGE_IN_ENABLED || !voice.bargeProbeActive() || !raw || raw === bargeBaselineRef.current) return;
    const heard = stripPresenceEcho(raw).trim();   // her own "mm-hmm" clips are not the user
    if (!heard) return;
    const hers = lastResponseRef.current || '';
    const words = heard.toLowerCase().match(/[a-z']+/g) ?? [];
    const herWords = new Set(hers.toLowerCase().match(/[a-z']+/g) ?? []);
    const novel = words.filter((w) => !herWords.has(w));
    const cue = novel.some((w) => INTERRUPT_WORDS.has(w));
    const notHers = novel.length >= 2 && (!hers || containmentRatio(heard, hers) < 0.5);
    if (!cue && !notHers) return;
    pendingInterruptedRef.current = lastResponseRef.current || null;
    interruptHer('voice');
    voice.confirmBargeIn();
    console.info(`[voice] barge-in on "${heard}"`);
  }, [streaming.committed, streaming.tentative, voice, interruptHer]);

  // Toggle voice mode. Before STARTING, proactively confirm the OS mic grant so
  // we trigger the macOS prompt (or a clear notice) instead of a silent
  // getUserMedia NotAllowedError. Stopping is always allowed.
  // Live speech-to-speech (dev, src/voice/liveSpeech.ts): with the setting on, the continuous voice button starts and
  // stops a conversation with the speech model in soul instead of the transcribe -> chat -> TTS path.
  const livePrefs = useLivePrefs();
  const [liveActive, setLiveActive] = useState(false);
  const liveActiveRef = useRef(false);
  const handleVoiceToggle = useCallback(async () => {
    if (LIVE_SPEECH_AVAILABLE && (liveActiveRef.current || (getLivePrefs().enabled && !voice.isListening))) {
      if (liveActiveRef.current) {
        liveActiveRef.current = false; setLiveActive(false); void liveStop();
        return;
      }
      try {
        if ((await window.electronAPI?.mic?.request?.()) === false) {
          showVoiceNotice('Microphone access is off, so voice mode can’t hear you.', 'mic');
          return;
        }
      } catch { /* older preload: soul opens the microphone itself */ }
      const r = await liveStart(
        { name: persona.displayName, persona: persona.prompt, voice: personaVoices.pocket, agentId: activeAgentId ?? undefined },
        profile?.name || 'friend',
      );
      if (!r) { showVoiceNotice('The speech model could not start. Is soul running?', 'generic'); return; }
      liveActiveRef.current = true; setLiveActive(true);
      return;
    }
    if (!voice.isListening) {
      try {
        const ok = await window.electronAPI?.mic?.request?.();
        if (ok === false) {
          showVoiceNotice(
            'Microphone access is off, so voice mode can’t hear you.',
            'mic',
          );
          return;
        }
      } catch {
        /* non-electron / older preload: fall through to voice.toggle */
      }
    }
    void voice.toggle();
  }, [voice, showVoiceNotice, persona.displayName, persona.prompt, personaVoices.pocket, activeAgentId, profile?.name]);
  // Turning the setting off ends a live conversation.
  useEffect(() => {
    if (!livePrefs.enabled && liveActiveRef.current) {
      liveActiveRef.current = false; setLiveActive(false); void liveStop();
    }
  }, [livePrefs.enabled]);

  const handleVideoCallToggle = useCallback(async () => {
    if (videoCall) {
      setVideoCall(false);
      camera.stop();
      if (voiceStartedByVideoRef.current) {
        voiceStartedByVideoRef.current = false;
        if (voice.isListening) void voice.stop();
      }
      return;
    }
    // The OS check is ADVISORY, never a gate. `askForMediaAccess('camera')`
    // can come back false in 20ms without ever showing a prompt, leaving the
    // status on 'not-determined': macOS attributes the request to whatever
    // launched the app, and when that is a terminal or a background process
    // that cannot present a prompt, it is refused outright. Gating on that
    // answer used to stop the camera being tried at all AND sent the user to
    // a Privacy pane where Unclaw has no row to switch on, because a row only
    // appears once an app has actually asked. So: short-circuit only on a
    // real denial, otherwise let getUserMedia be the authority.
    const cam = window.electronAPI?.camera;
    let camStatus: string | undefined;
    try { camStatus = await cam?.getStatus?.(); } catch { /* older preload */ }
    if (camStatus === 'denied' || camStatus === 'restricted') {
      showVoiceNotice('Camera access is off for Unclaw. Turn it on in Privacy and Security.', 'camera');
      return;
    }
    try { await cam?.request?.(); } catch { /* advisory only */ }
    const started = await camera.start();
    if (!started) {
      let after: string | undefined;
      try { after = await cam?.getStatus?.(); } catch { /* older preload */ }
      // Only the permission failure deserves the permission explanation. A
      // camera that opened and sent nothing has its own message, and telling
      // someone to relaunch the app would send them chasing the wrong thing.
      if (camera.errorKind === 'permission' && after === 'not-determined') {
        showVoiceNotice(
          'macOS would not let Unclaw ask for the camera, so there is nothing to switch on in Settings yet. Quit and open Unclaw from Applications rather than a terminal, then try again.',
          'camera-unasked',
        );
      } else {
        showVoiceNotice(camera.error ?? 'The camera could not be started.', 'camera');
      }
      return;
    }
    setVideoCall(true);
    // Continuous audio comes on with the call (mic permission + the same
    // start path the voice button uses), and the input bar takes its
    // voice-active shape through `voiceActive` as a result.
    if (!voice.isListening) {
      voiceStartedByVideoRef.current = true;
      await handleVoiceToggle();
    }
  }, [videoCall, camera, showVoiceNotice, voice, handleVoiceToggle]);

  // Voice started successfully → mic access is clearly fine, so retire any
  // lingering mic warning.
  useEffect(() => {
    if (voice.isListening) {
      setVoiceNotice((n) => (n?.kind === 'mic' ? null : n));
    }
  }, [voice.isListening]);
  useEffect(() => {
    if (camera.active) {
      setVoiceNotice((n) => (n?.kind === 'camera' ? null : n));
    }
  }, [camera.active]);

  // Muted for a while in voice mode: she checks in, gently, at most twice (2 min, then 5 min after that), and only
  // when she isn't already talking or replying. Unmuting or leaving voice mode cancels it.
  const muteReminderSendingRef = useRef(isSending);
  muteReminderSendingRef.current = isSending;
  useEffect(() => {
    if (!voice.isListening || !voice.muted) return undefined;
    const LINES = [
      "Hey, you're still on mute. Unmute whenever you want to talk.",
      "Just so you know, your mic's still muted, so I can't hear you.",
      "Psst, you're on mute. I'm right here whenever you're ready.",
      "Still muted on your end. Take your time, I'll be here.",
    ];
    let reminded = 0;
    let timer = 0;
    const fire = () => {
      if (isAISpeakingRef.current || muteReminderSendingRef.current) {
        timer = window.setTimeout(fire, 15_000);
        return;
      }
      const line = LINES[Math.floor(Math.random() * LINES.length)];
      reminded += 1;
      void speakViaSoul(line, { voices: personaVoicesRef.current })
        .then((r) => dispatchChatResultRef.current(r))
        .catch((e) => console.warn('[voice] mute reminder failed', e));
      if (reminded < 2) timer = window.setTimeout(fire, 5 * 60_000);
    };
    timer = window.setTimeout(fire, 2 * 60_000);
    return () => window.clearTimeout(timer);
  }, [voice.isListening, voice.muted]);

  // Listening reactions (backchannel): while the user speaks, ping soul so
  // the avatar visibly attends (brow flick on start, slow nods while they
  // keep talking, an acknowledgment nod when they stop). Soul gates all the
  // hard cases server-side (captured mode, cooldowns, avatar-speaking), so
  // this effect just mirrors the VAD state. The `sustained` interval only
  // runs while speech is actually held.
  // The turn runs from the first word to the end of the turn, pauses included (voice.isUserSpeaking drops at every
  // pause, which used to end her listening mid-sentence: a closing nod, then a fresh tilt when you went on).
  const listeningSpokeAtRef = useRef<number>(0);
  const userTurnActive = voice.state === 'speech' || voice.state === 'trailing';
  useEffect(() => {
    if (!userTurnActive) return;
    // Barge-in has its own choreography (mute + interrupt); skip reactions.
    if (isAISpeakingRef.current) return;
    listeningSpokeAtRef.current = Date.now();
    sendListeningEvent('start');
    const iv = window.setInterval(() => sendListeningEvent('sustained'), 2500);
    return () => {
      window.clearInterval(iv);
      // Acknowledge only real utterances, not VAD blips.
      if (Date.now() - listeningSpokeAtRef.current > 1200) {
        sendListeningEvent('end');
      }
    };
  }, [userTurnActive]);

  useEffect(() => {
    notifyAIFinishedRef.current = voice.notifyAIFinished;
  }, [voice.notifyAIFinished]);

  // Top-level badge poll. Independent of the panels, the rail
  // shows counts from app start, and refresh on every chat round
  // (so reminder tool calls reflect immediately). Gated on the
  // pixel-streaming connection: nothing hits soul before the stream
  // is up, so a cold launch doesn't burn requests against a server
  // that the user hasn't even seen the agent on yet.
  useEffect(() => {
    if (connectionState !== 'connected') return;
    let cancelled = false;
    const load = async () => {
      const r = await listReminders();
      if (!cancelled && r.available) {
        const open = r.reminders.filter(x => !x.completed_at);
        setReminders(open);
        setRemindersCount(open.length);
      }
    };
    void load();
    // Once a minute as well: the alert clock (useReminderAlerts) and the
    // Today list must see reminders the chat tools or another window made.
    const id = window.setInterval(() => { void load(); }, 60_000);
    return () => { cancelled = true; window.clearInterval(id); };
  }, [refreshKey, connectionState, remindersCount]);

  // Resume auth session on app start. Independent of stream state , 
  // the SignInScreen renders over the loading screen anyway, so the
  // user can authenticate while the UnClaw Engine is still warming up.
  useEffect(() => {
    // A signed-in account is now required. Drop any stale guest-mode
    // flag from an older build so prior "Continue without an account"
    // sessions land on the SignInScreen instead of silently bypassing it.
    try { localStorage.removeItem(GUEST_MODE_KEY); } catch { /* ignore */ }
    let cancelled = false;
    void (async () => {
      try {
        const stored = await loadStoredToken();
        if (cancelled) return;
        if (!stored) {
          setAuthToken(null);
          setAuthUser(null);
          // Self-heal. No stored session, but if an account previously
          // owned this machine's data then a sign-out (or a crash between
          // the two) left the account-scoped copies behind, and the app
          // would boot wearing the last user's character setup. Purge them
          // here so it cannot survive a restart either.
          //
          // Keyed on the STORED TOKEN being absent, never on the network
          // user-fetch failing: a signed-in user who is merely offline must
          // not be mistaken for a signed-out one and have their local data
          // deleted. The cloud copy is untouched regardless, so signing
          // back in restores everything.
          const priorOwner = await (async () => {
            try {
              const durable = await window.electronAPI?.getLocalOwner?.();
              if (durable) return durable;
            } catch { /* fall through */ }
            try { return localStorage.getItem(LOCAL_ACCOUNT_KEY); } catch { return null; }
          })();
          if (priorOwner) {
            try { await deleteSettings(); }
            catch (err) { console.warn('[auth] stale local settings purge failed', err); }
            clearLocalChatHistory();
            resetStack();
            resetEnvironment();
          }
          return;
        }
        const user = await fetchCurrentUser(stored);
        if (cancelled) return;
        if (user) {
          setAuthToken(stored);
          setAuthUser(user);
        } else {
          setAuthToken(null);
          setAuthUser(null);
        }
      } catch {
        if (!cancelled) {
          setAuthToken(null);
          setAuthUser(null);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [resetStack, resetEnvironment]);

  const handleSignedIn = useCallback((session: AuthSession) => {
    setAuthToken(session.token);
    setAuthUser(session.user);
  }, []);

  const handleSignOut = useCallback(async () => {
    // Wipe UE's applied config (outfit / colors / lighting) on the way out so
    // the next user's stream starts clean — the stream stays connected under
    // the SignInScreen, so this lands before anyone signs back in. Then re-run
    // the reconcile driver (same as reset session / reset account) so the
    // blanked stage gets the base character re-driven for the next sign-in,
    // rather than leaving a stale resolved flag on a now-empty stage.
    try {
      pixelStreaming?.emitUIInteraction({ EventType: 'reset', Timestamp: new Date().toISOString() });
    } catch { /* ignore */ }
    setTimeout(() => setUeSessionEpoch((e) => e + 1), 150);
    // Let an in-flight or queued settings push land before the local wipe.
    await flushSettingsPush();
    await signOut(authToken ?? null);

    // Drop the ACCOUNT-SCOPED local data with the session. Clearing React
    // state alone left soul holding the signed-out account's settings blob
    // (profile, roster, wardrobe) and the chat memory in localStorage, so a
    // logged-out app kept wearing the previous user's character setup, and
    // a guest on this machine inherited a stranger's profile.
    //
    // LOCAL only: the cloud copy is untouched, so signing back in restores
    // everything through reconcileForAccount (which treats cloud as
    // authoritative). BYOK keys stay too: they are device-scoped, not
    // account-scoped, and the owner-change path already scrubs them when a
    // DIFFERENT account claims the machine. Same reason the local-owner
    // marker survives: it is what lets that path tell "different account"
    // from "unknown", and wiping it here would silently hand the next
    // account the previous one's keys.
    try { await deleteSettings(); }
    catch (err) { console.warn('[signout] local settings clear failed', err); }
    clearLocalChatHistory();
    resetStack();
    resetEnvironment();

    setAuthToken(null);
    setAuthUser(null);
    setProfile(undefined);
    setWizardMode(null);
    // Allow a fresh sync if the user signs back in this session.
    profileSyncedRef.current = false;
  }, [authToken, pixelStreaming, resetStack, resetEnvironment]);

  // Account reset, wipes every local + cloud surface and drops the
  // app back to the SignInScreen (or first-run wizard for guests).
  // Bound to the "Reset all data" entry in the profile popover so the
  // user can re-test onboarding end-to-end without manually clearing
  // safeStorage / D1 / soul state.
  const handleResetAccount = useCallback(async () => {
    try {
      await resetEverything(authToken ?? null);
      // Drop the account's cloud chat too (chat lives in its own store, so
      // resetEverything — which clears the settings blob — doesn't cover it).
      if (authToken) await deleteCloudChat(authToken);
    } catch (err) {
      console.warn('[reset] some steps failed', err);
    }
    // Unclaim the machine so the next sign-in starts from a clean owner. Clear
    // BOTH the durable main-process marker and the localStorage mirror.
    try { await window.electronAPI?.clearLocalOwner?.(); } catch { /* ignore */ }
    try { localStorage.removeItem(LOCAL_ACCOUNT_KEY); } catch { /* ignore */ }
    clearLocalChatHistory();
    resetStack();
    setSelectedInstanceId(BASE_INSTANCE_ID);
    // Wipe UE's applied config so the reset is reflected in the live stream,
    // then re-run the reconcile driver so the blanked stage gets the base
    // character (Grace) re-driven in for the next sign-in / first run.
    try {
      pixelStreaming?.emitUIInteraction({ EventType: 'reset', Timestamp: new Date().toISOString() });
    } catch { /* ignore */ }
    setTimeout(() => setUeSessionEpoch((e) => e + 1), 150);
    // Drop everything in-memory so the next render starts from a
    // first-run shape: SignInScreen up (no token), profile unresolved
    // (will fall through to the wizard once auth is back).
    setAuthToken(null);
    setAuthUser(null);
    setProfile(undefined);
    setWizardMode(null);
    profileSyncedRef.current = false;
  }, [authToken, resetStack, pixelStreaming]);

  // Apply ONE instance's saved outfit to whatever character is currently live
  // in UE. Called at switch time (scope 'scene': the key light + backdrop are
  // persistent-level actors, they apply while UE is still swapping classes),
  // after a `characterReady` signal (scope 'outfit'), and with scope 'full'
  // on the paths where the character is already live (same-class fast path,
  // connect reconcile on-target). No-op when the instance has no saved
  // wardrobe -> the character keeps its authored UE defaults.
  //
  // The chain itself (sparse sends, ordering, pipelined fire + single ack
  // probe, the full descriptor contract) lives in
  // src/wardrobe/dressCharacter.ts. This wrapper owns the React-side
  // concerns: single-flight + cancellation. A run claims a fresh epoch unless
  // the caller passes one (the scene run at switch time and the outfit run at
  // characterReady share an epoch, so the outfit run doesn't cancel a scene
  // probe/re-fire still in flight). emitAgentSwitch / reset / disconnect bump
  // the epoch, so a superseded run stops at its next send instead of dressing
  // a character it no longer owns.
  //
  // `agentIdForWardrobe` is the instance being dressed, passed explicitly
  // rather than read off the active instance: this runs right after a swap,
  // when "active" may still be the character we just left.
  const currentInstanceRef = useRef(currentInstance);
  currentInstanceRef.current = currentInstance;
  const applyInstanceWardrobe = useCallback(async (
    w: WardrobeSettings | null | undefined,
    agentIdForWardrobe?: string | null,
    opts?: { scope?: DressScope; epoch?: number; instance?: AgentInstance | null },
  ) => {
    if (!pixelStreaming) return;
    // An instance with NO saved wardrobe still dresses: buildDressPayloads sends
    // -1 for every slot (keep-authored-default), which resets the character on a
    // switch instead of letting the previous character's outfit bleed through.
    const epoch = opts?.epoch ?? ++dressEpochRef.current;
    const isAlive = () => dressEpochRef.current === epoch;
    // The instance being dressed, and with it whether to leave the grooms
    // alone. The CALLER is the authority: every call site has the instance in
    // hand. Deriving it here by wardrobe OBJECT IDENTITY failed in exactly the
    // cases that matter, and failed silently:
    //   * a freshly imported MetaHuman has no saved wardrobe, so `w` is
    //     undefined and the find can never match;
    //   * the cloud-restore path passes roster objects that are not the ones
    //     in the stack, so identity comparison always misses;
    //   * during Add-character `currentInstance` is null (onAddSlot).
    // Each fell through to whatever was on stage, and an instance without
    // `identity.groomsDir` means skipGrooms false, which sends the CATALOG
    // hair index right after applyIdentity just applied the character's own
    // groom. That reads as "the import came in without its hair".
    const dressed = opts?.instance
      ?? agentStackRef.current.find((i) => w && i.wardrobe === w)
      ?? currentInstanceRef.current;
    // The INSTANCE answers this, never the agent: an import and a photo
    // character share the `unified` host, so asking "does any instance of this
    // agent carry grooms" withheld the catalog hair from every photo character
    // the moment one import existed.
    const skipGrooms = !!dressed?.identity?.groomsDir;
    if (skipGrooms) {
      console.log('[dress] imported grooms own this character; catalog hair/brows/lashes withheld',
        { instance: dressed?.id ?? null });
    }
    await dressCharacter({
      wardrobe: w ?? {},
      agentId: agentIdForWardrobe,
      scope: opts?.scope ?? 'full',
      skipGrooms,
      emit: (payload) => {
        pixelStreaming.emitUIInteraction({
          ...payload,
          Timestamp: new Date().toISOString(),
        });
      },
      waitForAck,
      isAlive,
    });
  }, [pixelStreaming, waitForAck]);
  applyInstanceWardrobeRef.current = applyInstanceWardrobe;

  // PHOTO IDENTITY: send the instance's dna/blob/basecolor to UE. Called from
  // BOTH spawn-completion paths (characterReady + the on-target reconcile),
  // mirroring the wardrobe re-apply discipline: an identity, like an outfit,
  // is renderer-owned state that must be re-asserted after every spawn.
  const emitApplyIdentity = useCallback((inst?: AgentInstance | null) => {
    const identity = inst?.identity;
    // Gate on the DNA, not the blob: the H3D tier produces a .dna + .ujnt and no
    // blob at all, and gating on blobPath silently dropped those identities.
    if (!identity?.dnaPath || !pixelStreaming) return;
    pixelStreaming.emitUIInteraction({
      EventType: 'applyIdentity',
      dnaPath: identity.dnaPath,
      // Superset descriptor: the v1 node reads blobPath, the v2 node reads
      // jointsPath and ignores the rest, so this is correct either side of the
      // Blueprint swap.
      blobPath: identity.blobPath ?? '',
      jointsPath: identity.jointsPath ?? '',
      baseColorPath: identity.baseColorPath ?? '',
      normalPath: identity.normalPath ?? '',
      // Exported grooms staged next to the .dna (Unreal import). The Level BP
      // hands the folder to ApplyGroomsFromFolder after the identity apply.
      groomsPath: identity.groomsDir ?? '',
      weight: 1.0,
      Timestamp: new Date().toISOString(),
    });
    console.log('[identity] applyIdentity sent for', inst?.agentId, identity);
  }, [pixelStreaming]);
  const emitApplyIdentityRef = useRef(emitApplyIdentity);
  emitApplyIdentityRef.current = emitApplyIdentity;

  // Vision-read body build -> the unified slider axes. Sent right after the
  // identity so the body matches the face. Harmless on non-unified hosts: the
  // subsystem logs "no BodyBlendComponent" and returns false.
  const emitBodyBlends = useCallback((inst?: AgentInstance | null) => {
    if (!pixelStreaming) return;
    // The unified rig exposes 8 body axes and 16 face axes as <Axis>_Lo/_Hi
    // morph pairs. BodyBlendComponent dispatches a single descriptor to BOTH
    // meshes (it picks FaceData or BodyData per component), so the face follows
    // the body automatically and a heavier or more feminine body cannot end up
    // wearing a head that does not match it.
    //
    // One resolver feeds this, the camera and the Customize sliders. Unreal
    // applies exactly what it is given and reads every omitted axis as 0, so
    // three separate answers meant whichever spoke last silently reset the
    // others: the photo read used to be sent alone on every spawn, which wiped
    // any sliders the user had saved.
    const axes = resolveBlendAxes({
      gender: inst?.identity?.gender, build: inst?.identity?.build,
      bodyAxes: inst?.identity?.bodyAxes, saved: inst?.wardrobe?.blendAxes,
    });
    if (Object.keys(axes).length === 0) return;
    pixelStreaming.emitUIInteraction({
      EventType: 'setBlendsUnified',
      axes,
      Timestamp: new Date().toISOString(),
    });
    console.log('[identity] setBlendsUnified sent for', inst?.agentId, axes);
  }, [pixelStreaming]);

  const emitBodyBlendsRef = useRef(emitBodyBlends);
  emitBodyBlendsRef.current = emitBodyBlends;

  // Photo-read hair and eye colour. Sent AFTER the dress chain, never before:
  // hair colour creates dynamic material instances on the groom components, and
  // swapping the hairstyle replaces those components and takes the colour with
  // them. Re-sent on every spawn and reconcile for the same reason the identity
  // and the environment are, since UE forgets renderer-owned state.
  //
  // The two take different routes. Hair colour races the groom: UE reloads the
  // groom asynchronously on every changeWardrobeItem, so it goes out on the
  // groom's own ready ack (updateHairSuccess / updateEyebrowSuccess, handled
  // with the clothing acks below; verified live 2026-09-03, one ack per reload,
  // each answered by changeHairColorSuccess). Eye colour is a face texture swap
  // that only needs the face to exist, so it follows the dress chain.
  const emitHairColor = useCallback((w?: WardrobeSettings | null) => {
    const hc = w?.hairColor;
    if (!pixelStreaming || !hc) return;
    if (hc.melanin === undefined && hc.redness === undefined) return;
    pixelStreaming.emitUIInteraction({
      EventType: 'changeHairColor',
      melanin: hc.melanin,
      redness: hc.redness,
      // Hair and brows only: real lashes stay dark whatever the hair does.
      targets: ['hair', 'brows'],
      Timestamp: new Date().toISOString(),
    });
    console.log('[appearance] changeHairColor sent', hc);
  }, [pixelStreaming]);
  const emitHairColorRef = useRef(emitHairColor);
  emitHairColorRef.current = emitHairColor;

  const emitEyeColor = useCallback((w?: WardrobeSettings | null) => {
    const iris = w?.eyeColor?.iris;
    if (!pixelStreaming || !iris) return;
    pixelStreaming.emitUIInteraction({
      EventType: 'changeEyeColor',
      iris,
      Timestamp: new Date().toISOString(),
    });
    console.log('[appearance] changeEyeColor sent', iris);
  }, [pixelStreaming]);

  const emitEyeColorRef = useRef(emitEyeColor);
  emitEyeColorRef.current = emitEyeColor;

  // GROOM-SETTLE FALLBACK. The dress chain ends with a confirmation re-send of
  // the groom items, so a colour sent "after the chain" still arrives while UE
  // is reloading the groom and lands on components about to be replaced. The
  // groom ack is the real fix; this covers a Blueprint that never sends one:
  // a single hair re-send once the groom system has surely settled, skipped
  // when an ack already re-coloured this epoch, dropped if the character
  // changed underneath it.
  const APPEARANCE_RESEND_MS = 2500;
  const appearanceResendRef = useRef<number | null>(null);
  const groomAckEpochRef = useRef(-1);
  const scheduleAppearanceResend = useCallback((w?: WardrobeSettings | null) => {
    if (appearanceResendRef.current != null) window.clearTimeout(appearanceResendRef.current);
    const epoch = dressEpochRef.current;
    appearanceResendRef.current = window.setTimeout(() => {
      appearanceResendRef.current = null;
      if (dressEpochRef.current !== epoch || groomAckEpochRef.current === epoch) return;
      console.log('[appearance] groom-settle re-send (no groom ack this epoch)');
      emitHairColorRef.current?.(w);
    }, APPEARANCE_RESEND_MS);
  }, []);
  const scheduleAppearanceResendRef = useRef(scheduleAppearanceResend);
  scheduleAppearanceResendRef.current = scheduleAppearanceResend;

  // Log UE's appearance acks. The Blueprint already sends them and nothing was
  // listening, which is why "hair colour did not apply" could not be pinned to a
  // side: no ack at all means the descriptor never reached UE, an ack with
  // failure means it arrived and matched no material.
  useEffect(() => {
    if (!pixelStreaming) return;
    const onResp = (resp: string) => {
      try {
        const m = JSON.parse(resp);
        if (typeof m?.EventType === 'string'
            && /^change(Hair|Eye)Color/.test(m.EventType)) {
          console.log('[appearance] UE ack:', m.EventType, m);
        }
      } catch { /* not ours */ }
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ps = pixelStreaming as any;
    ps.addResponseEventListener?.('unclaw-appearance-ack', onResp);
    return () => ps.removeResponseEventListener?.('unclaw-appearance-ack');
  }, [pixelStreaming]);

  // Log UE's identityApplied ack (observability only; the apply is UE-side
  // synchronous, nothing downstream blocks on this).
  useEffect(() => {
    if (!pixelStreaming) return;
    const onResponse = (resp: string) => {
      try {
        const msg = JSON.parse(resp);
        if (msg?.EventType === 'identityApplied') console.log('[identity] UE ack:', msg);
      } catch { /* not ours */ }
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ps = pixelStreaming as any;
    ps.addResponseEventListener?.('unclaw-identity-applied', onResponse);
    return () => ps.removeResponseEventListener?.('unclaw-identity-applied');
  }, [pixelStreaming]);

  // GLOBAL environment apply. The backdrop (changeBGColor + changeBGMaterial)
  // AND the key light (changeLightAngle + changeLightColor) are persistent-level
  // actors, not character-owned, so they're set once globally and re-asserted on
  // every switch (via the characterReady listener) + immediately whenever the
  // user changes them — the room + grade stay put across agents. Light fields
  // are emitted only when the user has actually configured them, so an unset
  // environment leaves UE's authored studio light alone (same guard the dress
  // chain used to use).
  // Last bgmode (backdrop material) UE was told, so applyEnvironment can skip
  // re-sending an unchanged material (which would reset the backdrop color).
  // Reset to undefined on disconnect so a reconnect re-asserts it once.
  const lastAppliedBgmodeRef = useRef<number | null | undefined>(undefined);
  const applyEnvironment = useCallback((opts?: { forceMaterial?: boolean }) => {
    if (!pixelStreaming) return;
    const e = environment;
    // Backdrop. ORDER MATTERS: changeBGMaterial swaps/re-instantiates the
    // backdrop material, which resets its color parameter to the material's
    // default (a frame later, even if we set the color right after) — so the
    // material MUST be applied BEFORE the color, or it wipes the color we just
    // set (the "bg color reverts on save" bug: applyEnvironment ran the color
    // then the material, and the material reset it).
    //
    // On a normal color-only re-apply we SKIP the material (send it only when
    // bgmode actually changed) precisely so it can't wipe the color. But on a
    // SESSION RESET, UE has dropped the backdrop back to its engine default, so
    // the material genuinely must be re-asserted first — callers on that path
    // pass forceMaterial. The order (material → color) is identical either way;
    // forceMaterial only decides WHETHER the material is re-sent, never after.
    const force = opts?.forceMaterial === true;
    let materialEmitted = false;
    if (e.bgmode != null && (force || e.bgmode !== lastAppliedBgmodeRef.current)) {
      pixelStreaming.emitUIInteraction({
        EventType: 'changeBGMaterial',
        bgmode: e.bgmode,
        Timestamp: new Date().toISOString(),
      });
      lastAppliedBgmodeRef.current = e.bgmode;
      materialEmitted = true;
    }
    const bgRgb = e.bgColorHex
      ? hexToRgb01(e.bgColorHex)
      : (BG_COLORS[e.bgColorIndex ?? 0] ?? BG_COLORS[0]);
    const ps = pixelStreaming;
    const emitColor = () => ps.emitUIInteraction({
      EventType: 'changeBGColor',
      'bgcolor.r': round3(bgRgb.r),
      'bgcolor.g': round3(bgRgb.g),
      'bgcolor.b': round3(bgRgb.b),
      value: round3(e.bgGlow ?? BG_GLOW_DEFAULT),
      Timestamp: new Date().toISOString(),
    });
    emitColor();
    // changeBGMaterial re-instantiates the backdrop material and resets its
    // color a FRAME LATER (async) — so the color we send right after gets wiped
    // by that late reset. This is why the saved color lands on SAVE (where the
    // material isn't re-sent, bgmode unchanged) but reverts on LOAD / reconnect
    // (where it is). When the material was (re)emitted, re-assert the color a
    // couple of beats later so it survives the material's async reset.
    if (materialEmitted) {
      window.setTimeout(emitColor, 200);
      window.setTimeout(emitColor, 600);
    }
    // Key light.
    if (e.lightingAngle != null) {
      pixelStreaming.emitUIInteraction({
        EventType: 'changeLightAngle',
        lightAngle: String(e.lightingAngle),
        Timestamp: new Date().toISOString(),
      });
    }
    if (e.accentColorHex != null || e.accentColorIndex != null || e.lightIntensity != null) {
      const lc = e.accentColorHex
        ? hexToRgb01(e.accentColorHex)
        : (ACCENT_COLORS[e.accentColorIndex ?? 0] ?? ACCENT_COLORS[0]);
      pixelStreaming.emitUIInteraction({
        EventType: 'changeLightColor',
        'lightColor.r': round3(lc.r),
        'lightColor.g': round3(lc.g),
        'lightColor.b': round3(lc.b),
        lightIntensity: round3(e.lightIntensity ?? LIGHT_INTENSITY_DEFAULT),
        Timestamp: new Date().toISOString(),
      });
    }
  }, [pixelStreaming, environment]);
  const applyEnvironmentRef = useRef(applyEnvironment);
  applyEnvironmentRef.current = applyEnvironment;
  // Set by the reconcile driver when it initiates a fresh spawn (cold boot /
  // reset / reconnect), so the NEXT characterReady re-asserts the global
  // environment. A plain user character switch does NOT set it — the backdrop
  // + light are persistent-level actors that survive a swap, so re-sending
  // them on every switch would be pure redundancy.
  const reapplyEnvOnNextReadyRef = useRef(false);
  // Re-apply the moment any environment setting changes (and once the stream is up).
  useEffect(() => {
    if (pixelStreaming) applyEnvironment();
  }, [environment, pixelStreaming, applyEnvironment]);

  // ===== Camera ==========================================================
  // We drive the camera explicitly (updateCameraFromLocation) instead of
  // letting it move as a side-effect of wardrobeModeOn/Off. The desired framing
  // is a function of (which character, are we customizing, the chosen mode):
  // each character has its own resting height. Customization always pulls back
  // to show the whole figure; otherwise the user's toggle (default / waist /
  // full) picks the shot. locB.x/y/z go on the wire as NUMBERS (UE reads them
  // with Get Number Field). Optionally pass an explicit agentId (e.g. from
  // characterReady, before activeAgentId state has caught up to the new spawn).
  const [cameraMode, setCameraMode] = useState<CameraMode>('default');
  // While customizing, face-region panes (hair / eyebrow / eyelash) want the
  // close resting shot instead of the full-figure pull-back, so the user can
  // actually see the grooms they're editing. CustomWardrobe reports this per
  // pane via onCloseUpChange. Defaults true because customization always opens
  // on the hair pane.
  const [customizeCloseUp, setCustomizeCloseUp] = useState(true);
  // Width of the Customize inspector when one is open (0 on the overview).
  const [customizePanelPx, setCustomizePanelPx] = useState(0);
  const lastCameraRef = useRef<[number, number, number]>([0, 0, 0]);
  const applyCamera = useCallback((agentIdOverride?: string | null) => {
    if (!pixelStreaming) return;
    const aid = agentIdOverride ?? activeAgentId;
    // Body shape moves the head: MascFem alone shifts it 12.2 cm end to end, and
    // the build axes add several more. Without this the face drifts up or down
    // in frame depending on how the character is built.
    const axes = resolveBlendAxes({
      gender: currentInstance?.identity?.gender, build: currentInstance?.identity?.build,
      bodyAxes: currentInstance?.identity?.bodyAxes, saved: currentInstance?.wardrobe?.blendAxes,
    });
    const [cx, y, z] = customizationActive
      ? (customizeCloseUp ? cameraCustomizeFace(aid, axes) : cameraCustomize(aid, axes))
      : setupActive
        ? cameraSetup(cameraForMode(aid, cameraMode, axes))
        : cameraForMode(aid, cameraMode, axes);
    // An open inspector slides her left so the panel never covers her.
    const x = customizationActive
      ? cx + cameraPanelShift(customizeCloseUp, customizePanelPx, window.innerWidth)
      : cx;
    lastCameraRef.current = [x, y, z];
    pixelStreaming.emitUIInteraction({
      EventType: 'updateCameraFromLocation',
      'locB.x': round3(x),
      'locB.y': round3(y),
      'locB.z': round3(z),
      Timestamp: new Date().toISOString(),
    });
  }, [pixelStreaming, activeAgentId, customizationActive, customizeCloseUp, customizePanelPx, cameraMode,
      setupActive,
      currentInstance?.identity?.gender, currentInstance?.identity?.build,
      currentInstance?.identity?.bodyAxes, currentInstance?.wardrobe?.blendAxes]);
  const applyCameraRef = useRef(applyCamera);
  applyCameraRef.current = applyCamera;

  // Action camera. When a big body animation fires (kiss / dance / hello /
  // celebrate / star-wars), briefly pull the camera back to the medium (waist)
  // shot to reveal the whole gesture, hold ~1.5s, then return to the live
  // framing. Skipped while customizing (that owns its own framing) and when
  // already at the full pull-back (a move to waist would zoom IN). Re-arming
  // (a second action) restarts the hold; the restore reads the CURRENT mode via
  // applyCameraRef, so a manual toggle mid-action is honored.
  // Hold the measured length of each animation (queried from the UE assets,
  // 2026-08-26, headless get_play_length) plus ~600ms for the camera travel
  // and the pose to settle, so the camera stays wide for the WHOLE gesture
  // and only then eases home. The old flat 1500ms returned mid-dance.
  //   do_dance                Silly_Dancing_Anim      7.625s
  //   give_a_kiss             Blow_A_Kiss_Anim        4.583s
  //   say_hello               WavingHand_Anim         4.583s
  //   react_as_star_wars_fan  Saber idle/fight        7.542-8.167s
  //   celebrate               Cheering_Anim           1.875s (genuinely short)
  // If UE ever loops one of these in the BP, bump its hold here.
  const ACTION_CAMERA_HOLD_MS: Record<string, number> = {
    do_dance: 8200,
    give_a_kiss: 5200,
    say_hello: 5200,
    react_as_star_wars_fan: 8800,
    celebrate: 2500,
  };
  const ACTION_CAMERA_HOLD_DEFAULT_MS = 4000;
  const actionCameraTimerRef = useRef<number | null>(null);
  const triggerActionCamera = useCallback((actionName?: string) => {
    if (!pixelStreaming || customizationActive || cameraMode === 'full') return;
    const [x, y, z] = cameraForMode(activeAgentId, 'waist');
    pixelStreaming.emitUIInteraction({
      EventType: 'updateCameraFromLocation',
      'locB.x': round3(x),
      'locB.y': round3(y),
      'locB.z': round3(z),
      Timestamp: new Date().toISOString(),
    });
    const holdMs = (actionName && ACTION_CAMERA_HOLD_MS[actionName]) || ACTION_CAMERA_HOLD_DEFAULT_MS;
    if (actionCameraTimerRef.current !== null) window.clearTimeout(actionCameraTimerRef.current);
    actionCameraTimerRef.current = window.setTimeout(() => {
      actionCameraTimerRef.current = null;
      applyCameraRef.current?.();
    }, holdMs);
  }, [pixelStreaming, activeAgentId, customizationActive, cameraMode]);
  triggerActionCameraRef.current = triggerActionCamera;

  // Re-frame whenever the active character, the customize mode, or the chosen
  // camera mode changes (and once the stream is up). characterReady also nudges
  // this (below) so a fresh cold-boot spawn — which the connect-time emit races
  // ahead of — still lands.
  useEffect(() => {
    if (pixelStreaming) applyCamera();
  }, [activeAgentId, customizationActive, cameraMode, pixelStreaming, applyCamera]);

  // Customize listens to UE replies (update*Success acks, hotspot positions).
  // Each subscription gets its own listener name so they never replace each other.
  const ueSubSeqRef = useRef(0);
  const subscribeUE = useCallback((fn: (raw: string) => void) => {
    const ps = pixelStreaming as unknown as {
      addResponseEventListener?: (name: string, f: (raw: string) => void) => void;
      removeResponseEventListener?: (name: string) => void;
    } | null;
    if (!ps?.addResponseEventListener) return () => {};
    const name = `unclaw-customize-${++ueSubSeqRef.current}`;
    ps.addResponseEventListener(name, fn);
    return () => ps.removeResponseEventListener?.(name);
  }, [pixelStreaming]);

  // Dev only: send a raw descriptor to UE from DevTools (camera and hotspot calibration).
  useEffect(() => {
    if (!import.meta.env.DEV || !pixelStreaming) return undefined;
    const w = window as unknown as { __unclawDev?: Record<string, unknown> };
    w.__unclawDev = { ...(w.__unclawDev ?? {}), emitUE: (p: Record<string, unknown>) => pixelStreaming.emitUIInteraction(p), lastCamera: () => lastCameraRef.current };
    return undefined;
  }, [pixelStreaming]);


  // Mood-accent bleed. The GLOBAL key-light color the user picks
  // also seeps into the UI via two CSS vars (`--mood-accent`
  // for solid spots, `--mood-tint-faint` for the hairline-top gradient).
  // Very subtle: only the chrome edges and a single decorative period
  // in the Greeting pick this up. The system `--accent` (focus, save,
  // error) stays ember red regardless so meaning never shifts with mood.
  // Fires whenever the global light color changes; falls back to the
  // ember-red default if no light is configured.
  useEffect(() => {
    const c = environment.accentColorHex
      ? { hex: environment.accentColorHex, ...hexToRgb01(environment.accentColorHex) }
      : (ACCENT_COLORS[environment.accentColorIndex ?? 0] ?? ACCENT_COLORS[0]);
    const r = Math.round(c.r * 255);
    const g = Math.round(c.g * 255);
    const b = Math.round(c.b * 255);
    const root = document.documentElement.style;
    root.setProperty('--mood-accent', c.hex);
    // Low-alpha tint used by the hairline-top utility class. Sits at
    // ~22% so it reads as "ambient light catching the lip of the glass"
    // rather than as a colored decoration. Mixed with a small white
    // bias so very dark chosen lights (none in the current palette,
    // but defensive for future palette additions) still register as
    // a highlight rather than disappearing.
    root.setProperty('--mood-tint-faint',
      `rgba(${r}, ${g}, ${b}, 0.22)`);
    root.setProperty('--mood-tint-soft',
      `rgba(${r}, ${g}, ${b}, 0.14)`);
  }, [environment.accentColorHex, environment.accentColorIndex]);

  // Live mirrors so the characterReady listener (subscribed once per stream)
  // reads the current roster + the instance we're switching INTO without
  // re-subscribing on every change. `wardrobeTargetRef` follows the selected
  // real instance; it's already settled by the time UE's post-swap signal
  // lands (the swap round-trip is far slower than React's commit).
  const agentStackRef = useRef(agentStack);
  agentStackRef.current = agentStack;
  const wardrobeTargetRef = useRef<string>(BASE_INSTANCE_ID);
  useEffect(() => {
    if (selectedInstanceId !== ADD_SLOT) wardrobeTargetRef.current = selectedInstanceId;
  }, [selectedInstanceId]);

  // SWAPS: UE emits `{EventType:"characterReady", agentId}` the instant a
  // swapped-in character finishes spawning (OnCharacterChanged). That's our cue
  // to dress it — apply the target instance's saved outfit so it arrives already
  // wearing the right clothes + colors. No-op when the instance was never
  // customized (keeps the character's authored defaults).
  // Flips once the connection is resolved — either UE answered our connect-time
  // fetchCurrentAgent query, or a swap's characterReady arrived. Gates the
  // connect retry below; re-armed on disconnect.
  const initialResolvedRef = useRef(false);

  // The character UE currently has on-screen (agentId, lowercased), as confirmed
  // by `characterReady` or the connect-time reconcile. null until UE answers.
  // The onboarding wizard waits until this is the base agent (Grace) before
  // firing its first pre-recorded line, so the welcome audio never plays into the
  // black/transitioning stage before Grace exists — and because we re-resolve on
  // every (re)connect, a refresh mid-onboarding replays the line. Reset on
  // disconnect so a reconnect re-gates.
  const [ueActiveAgentId, setUeActiveAgentId] = useState<string | null>(null);

  // SWAPS: UE emits characterReady when a swapped-in character spawns; dress it
  // with the target instance's saved outfit. No-op when never customized.
  useEffect(() => {
    if (!pixelStreaming) return;
    const onResponse = (raw: string) => {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { return; }
      if (!parsed || typeof parsed !== 'object') return;
      const msg = parsed as { EventType?: unknown; agentId?: unknown };
      if (msg.EventType !== 'characterReady') return;
      initialResolvedRef.current = true;
      const inst = agentStackRef.current.find((i) => i.id === wardrobeTargetRef.current);
      // Record which character UE actually spawned. Fall back to the instance we
      // switched into when the signal omits agentId.
      const spawned =
        (typeof msg.agentId === 'string' && msg.agentId)
          ? msg.agentId.toLowerCase()
          : (inst?.agentId?.toLowerCase() ?? null);
      // Swap succeeded: clear the agentSwitchFailed retry + dispatch state.
      lastSwitchTargetRef.current = null;
      switchRetryRef.current = 0;
      switchDispatchedRef.current = null;
      ueActiveAgentRef.current = spawned;
      setUeActiveAgentId(spawned);
      // Re-frame the camera for the character that just spawned. Every switch
      // lands here (each character is a different height), and passing `spawned`
      // explicitly avoids racing the activeAgentId state update. Fires on cold
      // boot too (this is the reliable point after UE is actually ready).
      applyCameraRef.current?.(spawned);
      // Re-assert the GLOBAL environment (backdrop + key light) ONLY when this
      // spawn is part of a session (re)establishment (cold boot / reset /
      // reconnect) — where UE came up at its default. A user-initiated
      // character switch keeps the persistent backdrop, so we don't re-send it.
      if (reapplyEnvOnNextReadyRef.current) {
        reapplyEnvOnNextReadyRef.current = false;
        // Session (re)establishment: UE reset the backdrop to its default, so
        // force the material to re-assert BEFORE the color (material → color).
        applyEnvironmentRef.current?.({ forceMaterial: true });
      }
      // Stale/racing-signal guard: only dress when the character UE actually
      // spawned (msg.agentId) matches the instance we're targeting.
      // Case-insensitive: UE echoes the id it spawned and the casing has not
      // always matched ours. A mismatch here skips the customization open AND
      // the whole dress chain, so a stray capital reads as "hair, brows and the
      // naming screen all silently missing".
      if (inst && typeof msg.agentId === 'string' && msg.agentId
          && inst.agentId.toLowerCase() !== msg.agentId.toLowerCase()) {
        return;
      }
      // If this ready signal completes the swap we initiated, the scene half
      // (light + backdrop) already fired at switch time: finish with the
      // outfit half under the SAME epoch. Any other arrival (a swap driven
      // from outside switchUeToAgent, a stale pending entry) dresses in full
      // under a fresh epoch.
      const pending = pendingSwitchRef.current;
      const continuesSwitch =
        pending != null &&
        inst != null &&
        pending.agentId === inst.agentId.toLowerCase() &&
        dressEpochRef.current === pending.epoch;
      if (continuesSwitch) pendingSwitchRef.current = null;
      console.log('[dress] characterReady spawned=', spawned, 'inst=', inst?.id,
        inst?.agentId, 'wardrobe=', JSON.stringify(inst?.wardrobe ?? null));
      settleAfterCharacterReady();   // web renderer: one engine collection once dressing has gone out (hair shading)
      // Photo identity FIRST: the body just spawned (this is the only signal
      // that the async load finished), so the dna/blob/basecolor descriptor
      // lands on a real face before the outfit chain runs. Fire-and-forget:
      // UE acks with identityApplied (logged below); the morph/DNA apply is
      // synchronous UE-side so the dress chain can pipeline behind it.
      emitApplyIdentityRef.current?.(inst);
      emitBodyBlendsRef.current?.(inst);
      setStageReadyFor(inst?.id ?? null);
      // Fresh-generation landing: open the customization UI (name + style)
      // once the newly created custom character is actually on stage.
      // Case-insensitive for the same reason the guard above is: UE echoes the
      // id it spawned and the casing has not always matched ours.
      if (customizeOnReadyRef.current
          && customizeOnReadyRef.current.toLowerCase() === String(spawned).toLowerCase()) {
        customizeOnReadyRef.current = null;
        // Celebrate as the customization page arrives with the finished
        // character. Scoped to a fresh generation only, never an ordinary
        // switch, so it stays a moment rather than becoming wallpaper.
        pixelStreaming?.emitUIInteraction({
          EventType: 'fireworks',
          Timestamp: new Date().toISOString(),
        });
        console.log('[fx] fireworks sent for', spawned);
        openCustomizationRef.current?.();
      }
      // Dress the per-character OUTFIT (clothing/colors/blends) now that the body
      // exists. Light + backdrop are GLOBAL and were re-asserted by
      // applyEnvironmentRef above, so they're not part of this per-instance
      // chain. A continued switch reuses its epoch; any other arrival (a swap
      // driven from outside switchUeToAgent, or a stale pending entry) dresses
      // under a fresh epoch.
      // Hair colour must land AFTER the groom does: it creates dynamic material
      // instances on the groom components, and swapping the hairstyle replaces
      // those components, taking the colour with them. Same shape as the groom
      // race that ate hair descriptors on switch.
      void applyInstanceWardrobe(
        inst?.wardrobe, inst?.agentId,
        continuesSwitch
          ? { scope: 'outfit', epoch: pending.epoch, instance: inst }
          : { instance: inst },
      ).then(() => {
        emitEyeColorRef.current?.(inst?.wardrobe);
        scheduleAppearanceResendRef.current?.(inst?.wardrobe);
      });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ps = pixelStreaming as any;
    ps.addResponseEventListener?.('unclaw-character-ready', onResponse);
    return () => ps.removeResponseEventListener?.('unclaw-character-ready');
  }, [pixelStreaming, applyInstanceWardrobe]);

  // PER-SLOT CLOTHING COLOUR. The merged agentSwitch carries the wardrobe
  // INDICES; UE async-loads each garment mesh and reports updateTopSuccess /
  // updateBottomSuccess / updateShoesSuccess once that mesh lands. A garment's
  // colour (a dynamic material instance) can only take AFTER its mesh exists, so
  // we send changeClothingColor off these signals — the moment each slot is
  // ready, coloured from the selected instance's saved pair. No-op when the slot
  // has no saved colour (keeps the mesh default). The hair and eyebrow grooms
  // ride the same signal with the HAIR colour: their dynamic material instances
  // only exist once the async groom load completes, which is exactly what
  // updateHairSuccess / updateEyebrowSuccess report. Live edits during
  // customization colour directly (the character is already on-screen), so
  // they don't need this.
  useEffect(() => {
    if (!pixelStreaming) return;
    const CAT_FOR: Record<string, 'top' | 'bottom' | 'shoes'> = {
      updateTopSuccess: 'top', updateBottomSuccess: 'bottom', updateShoesSuccess: 'shoes',
    };
    const onUpdate = (raw: string) => {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { return; }
      const et = (parsed as { EventType?: unknown })?.EventType;
      if (typeof et !== 'string') return;
      const inst = agentStackRef.current.find((i) => i.id === wardrobeTargetRef.current);
      if (et === 'updateHairSuccess' || et === 'updateEyebrowSuccess') {
        groomAckEpochRef.current = dressEpochRef.current;
        console.log('[appearance] groom ack', et, 'for', inst?.id);
        emitHairColorRef.current?.(inst?.wardrobe);
        return;
      }
      const cat = CAT_FOR[et];
      if (!cat) return;
      const pair = inst?.wardrobe?.clothingColors?.[cat];
      if (!pair) return; // no saved colour for this slot -> leave the mesh default
      const c1 = pair.c1Hex ? hexToRgb01(pair.c1Hex) : (CLOTHING_COLORS[pair.c1] ?? CLOTHING_COLORS[0]);
      const c2 = pair.c2Hex ? hexToRgb01(pair.c2Hex) : (CLOTHING_COLORS[pair.c2] ?? CLOTHING_COLORS[0]);
      pixelStreaming.emitUIInteraction({
        EventType: 'changeClothingColor',
        wardrobeCategory: cat,
        'color1.r': c1.r.toFixed(3), 'color1.g': c1.g.toFixed(3), 'color1.b': c1.b.toFixed(3),
        'color2.r': c2.r.toFixed(3), 'color2.g': c2.g.toFixed(3), 'color2.b': c2.b.toFixed(3),
        Timestamp: new Date().toISOString(),
      });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ps = pixelStreaming as any;
    ps.addResponseEventListener?.('unclaw-update-success', onUpdate);
    return () => ps.removeResponseEventListener?.('unclaw-update-success');
  }, [pixelStreaming]);

  // SWAP FAILURE: the UE subsystem now broadcasts `agentSwitchFailed` when a
  // swap's cast fails or resolves to blank (previously it stalled silently and
  // the frontend waited forever on a characterReady that never came). Replay
  // the last requested switch — the C++ generation counter dedupes duplicate
  // in-flight loads, so a replay is safe — up to a bounded number of times,
  // then fall back to the reconcile driver so the UI always converges on
  // whatever UE actually settled on.
  useEffect(() => {
    if (!pixelStreaming) return;
    const onFailed = (raw: string) => {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { return; }
      if (!parsed || typeof parsed !== 'object') return;
      if ((parsed as { EventType?: unknown }).EventType !== 'agentSwitchFailed') return;
      // On the Add picker the stage is intentionally blank; UE rejecting the
      // 'blank' agentSwitch is EXPECTED. Don't retry or reconcile — that would
      // drag the last agent back onto the hidden stage. Cancel handles restore.
      if (onAddSlotRef.current) return;
      // A same-id blank interstitial (grace → blank → grace) is mid-flight; the
      // 'blank' rejection is expected and the scheduled respawn will bring the
      // character back. Don't retry/reconcile off it.
      if (sameIdBlankRef.current != null) return;
      const target = lastSwitchTargetRef.current;
      // If UE confirmed this swap DISPATCHED (agentSwitchSuccess) and it still
      // failed, the id was valid but the incoming class isn't a BP_CharacterBase
      // / resolved blank: replaying the identical id would just dispatch-then-
      // fail again. Reconcile to UE's truth instead of retrying.
      const dispatched = switchDispatchedRef.current;
      switchDispatchedRef.current = null;
      const dispatchFailed =
        dispatched != null &&
        target != null &&
        dispatched === target.agentId.toLowerCase();
      if (!target || dispatchFailed || switchRetryRef.current >= SWITCH_MAX_RETRIES) {
        // Nothing safe to replay, dispatch-then-cast-failed, or out of retries:
        // reconcile to whatever UE actually settled on.
        lastSwitchTargetRef.current = null;
        switchRetryRef.current = 0;
        setUeSessionEpoch((e) => e + 1);
        return;
      }
      switchRetryRef.current += 1;
      // Small backoff so a replay doesn't land inside the same load window.
      setTimeout(() => {
        switchUeToAgentRef.current?.(target.agentId, target.dir, target.wardrobe);
      }, 400);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ps = pixelStreaming as any;
    ps.addResponseEventListener?.('unclaw-agent-switch-failed', onFailed);
    return () => ps.removeResponseEventListener?.('unclaw-agent-switch-failed');
  }, [pixelStreaming]);

  // SWAP DISPATCHED: UE emits `agentSwitchSuccess` right after the `Swap to
  // Character` node runs in the `agentSwitch` event — the swap left the gate
  // with a valid, latched id. This is the early positive signal (characterReady
  // still follows once the body spawns + binds). We record the dispatched id so
  // a subsequent agentSwitchFailed is treated as a genuine cast failure (don't
  // replay the same id) rather than a never-dispatched swap, and reset the retry
  // counter since the swap is genuinely progressing.
  useEffect(() => {
    if (!pixelStreaming) return;
    const onDispatched = (raw: string) => {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { return; }
      if (!parsed || typeof parsed !== 'object') return;
      if ((parsed as { EventType?: unknown }).EventType !== 'agentSwitchSuccess') return;
      switchDispatchedRef.current = lastSwitchTargetRef.current?.agentId.toLowerCase() ?? null;
      switchRetryRef.current = 0;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ps = pixelStreaming as any;
    ps.addResponseEventListener?.('unclaw-agent-switch-success', onDispatched);
    return () => ps.removeResponseEventListener?.('unclaw-agent-switch-success');
  }, [pixelStreaming]);

  // RECONCILE on connect: UE answers our fetchCurrentAgent query with the
  // character it's currently showing (same shape as characterReady). Decide:
  //   - blank / a DIFFERENT character -> agentSwitch(target); its characterReady
  //       dresses it (first-load + cross-character reloads ride this path).
  //   - ALREADY the target character  -> do NOT switch (this is the fix: a
  //       frontend reload while UE is already on that character would otherwise
  //       loop switching to itself). Instead re-init this instance's clothes +
  //       colors directly, since UE may be wearing another Grace instance's
  //       outfit / engine defaults.
  useEffect(() => {
    if (!pixelStreaming) return;
    const onResponse = (raw: string) => {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { return; }
      if (!parsed || typeof parsed !== 'object') return;
      const msg = parsed as { EventType?: unknown; agentId?: unknown };
      if (msg.EventType !== 'fetchCurrentAgent') return;
      // A late reply that lands while the Add picker is open must not drive a
      // character onto the intentionally-blank stage.
      if (onAddSlotRef.current) return;
      if (initialResolvedRef.current) return; // only the connect-time query acts
      initialResolvedRef.current = true;
      const inst = agentStackRef.current.find((i) => i.id === wardrobeTargetRef.current)
        ?? agentStackRef.current[0];
      if (!inst) return;
      // UE sends an FName ToString; normalize casing on both sides so the
      // already-on-target check can't miss on a casing drift.
      const ueAgent = (typeof msg.agentId === 'string' ? msg.agentId : '').toLowerCase();
      const onBlank = !ueAgent || ueAgent === 'none' || ueAgent === 'blank';
      if (!onBlank && ueAgent === inst.agentId.toLowerCase()) {
        // UE is already showing this character — don't re-switch (would loop on
        // reload). Just re-apply THIS instance's outfit, since UE may be wearing
        // another instance's look or the engine defaults.
        const live = ueAgent || inst.agentId.toLowerCase();
        ueActiveAgentRef.current = live;  // already on-screen; no characterReady will fire
        setUeActiveAgentId(live);
        // Identity before outfit, same as the characterReady path: this
        // reconcile lands on an already-live character with no ready signal.
        emitApplyIdentityRef.current?.(inst);
        setStageReadyFor(inst?.id ?? null);
        emitBodyBlendsRef.current?.(inst);
        // Colours AFTER the outfit, as at characterReady: the chain re-applies
        // the groom, and a colour sent ahead of that leaves with the old groom.
        void applyInstanceWardrobe(inst.wardrobe, inst.agentId, { instance: inst }).then(() => {
          emitEyeColorRef.current?.(inst.wardrobe);
          scheduleAppearanceResendRef.current?.(inst.wardrobe);
        });
        // Re-assert the GLOBAL environment (backdrop color + key light) too.
        // No characterReady fires on this path, so without this the saved
        // backdrop color silently reverts to UE's default on any reconcile
        // that lands on an already-live character (warm reconnect, soul
        // restart, reset) — read as "the bg color doesn't save". This is a
        // reset path (UE dropped the backdrop to default), so force the
        // material to re-assert BEFORE the color (material → color).
        applyEnvironmentRef.current?.({ forceMaterial: true });
        // Same reasoning for the camera: no characterReady fires here, so
        // re-frame for the already-live character (warm reconnect / reset).
        applyCameraRef.current?.(live);
      } else {
        // Blank or a different character: switch through the same path the
        // carousel uses, so the scene half (light + backdrop) applies while
        // the character loads and characterReady finishes the outfit. This is
        // a session-(re)establishment spawn (cold boot / reset / reconnect),
        // so flag the resulting characterReady to re-assert the environment.
        reapplyEnvOnNextReadyRef.current = true;
        switchUeToAgent(inst.agentId, 1, inst.wardrobe);
      }
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ps = pixelStreaming as any;
    ps.addResponseEventListener?.('unclaw-fetch-current-agent', onResponse);
    return () => ps.removeResponseEventListener?.('unclaw-fetch-current-agent');
  }, [pixelStreaming, applyInstanceWardrobe, switchUeToAgent]);

  // Connect-time driver: ask UE which character it's on, and KEEP asking until
  // it answers. On a cold launch the stream connects several seconds before UE's
  // character subsystem is ready to answer descriptors, so the early queries go
  // unanswered — we must poll through the whole boot, not give up after a few
  // tries (that left the user stranded on the blank stage until a manual switch).
  // The reconcile listener above flips initialResolvedRef + acts on the reply.
  // Re-armed on disconnect so a reconnect re-reconciles.
  useEffect(() => {
    if (connectionState !== 'connected') {
      initialResolvedRef.current = false;
      // Stream gone: whatever dressing chain / idle-revert was in flight
      // belongs to a session that no longer exists.
      dressEpochRef.current += 1;
      cancelScheduledIdleRevert();
      ueActiveAgentRef.current = null;
      setUeActiveAgentId(null);
      // Fresh session will need the backdrop material re-asserted.
      lastAppliedBgmodeRef.current = undefined;
      return;
    }
    // On the Add picker the stage is intentionally blank. Don't drive a
    // character in (a reconnect here should stay blank behind the picker);
    // Cancel leaves ADD_SLOT first, which re-bumps the epoch and re-runs this
    // driver with a real target.
    if (onAddSlotRef.current) return;
    // Re-arm on every (re)connect AND every ueSessionEpoch bump (reset
    // session / reset account). A reset drops UE back to the blank stage
    // without dropping the stream, so we must clear the resolved flag and
    // re-drive from scratch, exactly like a fresh connect.
    initialResolvedRef.current = false;
    dressEpochRef.current += 1;
    cancelScheduledIdleRevert();
    ueActiveAgentRef.current = null;
    setUeActiveAgentId(null);
    // A reset/reconnect clears UE's backdrop material back to default, so the
    // material must be re-asserted by the next applyEnvironment. Clear the
    // skip-cache (otherwise applyEnvironment thinks UE still has it and the
    // backdrop stays default after a reset).
    lastAppliedBgmodeRef.current = undefined;
    let attempts = 0;
    const ask = () => {
      if (initialResolvedRef.current) return;
      attempts += 1;
      pixelStreaming?.emitUIInteraction({ EventType: 'fetchCurrentAgent' });
    };
    ask(); // fire immediately on connect / reset
    const MAX = 90; // poll ~90s — well past UE's cold-boot window — before bailing
    const id = setInterval(() => {
      if (initialResolvedRef.current || attempts >= MAX) { clearInterval(id); return; }
      ask();
    }, 1000);
    return () => clearInterval(id);
  }, [connectionState, pixelStreaming, ueSessionEpoch]);

  // Soft session reset, tells Unreal to drop back to neutral pose +
  // clear any in-progress speech, then immediately re-applies the
  // user's saved wardrobe so the character returns to THEIR look,
  // not the engine default. Doesn't touch auth, profile, keys, or
  // chat memory.
  const handleResetSession = useCallback(() => {
    if (!pixelStreaming) return;
    pixelStreaming.emitUIInteraction({
      EventType: 'reset',
      Timestamp: new Date().toISOString(),
    });
    // UE drops back to the blank stage on reset. Re-run the connect-time
    // reconcile driver so the frontend re-drives the character onto the
    // fresh session and dresses it from its saved wardrobe, just like a
    // cold connect. Bump on a short delay so UE has processed the reset
    // before we query its current character (avoids reconciling against
    // the pre-reset state).
    setTimeout(() => setUeSessionEpoch((e) => e + 1), 150);
  }, [pixelStreaming]);

  // Fetch the user profile, but only once the stream is connected.
  // Null -> open the onboarding wizard in firstRun mode. Any non-null
  // profile lets us silently skip onboarding and feed the saved name
  // into the greeting / system prompts. Server-side rendering of the
  // profile into chat prompts happens automatically in soul, so we
  // don't have to thread profile values into the systemExtension here.
  const profileSyncedRef = useRef(false);
  useEffect(() => {
    // Profile sync runs once we have BOTH a connected stream AND a signed-in
    // account. Reconcile the ACCOUNT'S cloud profile against the machine's
    // local state, scoping local data to the account so a new login can't
    // inherit a previous account's (or guest's) profile/keys.
    if (connectionState !== 'connected') return;
    if (!authToken || !authUser) return;
    if (profileSyncedRef.current) return;
    profileSyncedRef.current = true;

    const accountId = authUser.id;
    let cancelled = false;
    void (async () => {
      try {
        // Prefer the durable main-process marker (survives a localStorage wipe
        // that would otherwise look like an owner change and nuke the user's
        // BYOK keys); fall back to the legacy localStorage marker so existing
        // installs migrate cleanly on their first post-update sign-in.
        const localOwner = await (async () => {
          try {
            const durable = await window.electronAPI?.getLocalOwner?.();
            if (durable) return durable;
          } catch { /* fall through to localStorage */ }
          try { return localStorage.getItem(LOCAL_ACCOUNT_KEY); } catch { return null; }
        })();
        // A local edit that never reached the cloud (offline, quit mid-push,
        // expired session) goes up FIRST, merged on conflict, so the hydrate
        // below cannot clobber it. Only this account's own pending document.
        const pending = readPendingSettings();
        if (pending && pending.accountId === accountId) {
          await requestSettingsPush(pending.settings, authToken, accountId);
        }
        const { profile: p, ownerChanged, cloudUnavailable, cloudVersion } = await reconcileForAccount(accountId, authToken, localOwner);
        if (cancelled) return;
        noteCloudVersionNumber(cloudVersion ?? null);
        // Cloud couldn't be read (expired token / network / Cloudflare edge).
        // `p` is the local read-cache shown for continuity, but we must change
        // NOTHING in the cloud and treat NOTHING local as authoritative — that
        // promotion is the bug that clobbers the real cloud profile with stale
        // local. Let it retry on the next connect/sign-in cycle.
        if (cloudUnavailable) {
          // localStorage already holds the freshest roster; soul's copy can be
          // older (a mirror that was skipped or failed), so do NOT hydrate it.
          setProfile(p && p.name ? { ...p, name: firstName(p.name) } : p);
          profileSyncedRef.current = false; // allow a retry once cloud is reachable
          return;
        }

        if (ownerChanged) {
          // The machine is changing hands to this account (different prior
          // account, a guest session, or a fresh device). The previous owner's
          // API keys + local chat history are machine-local secrets that must
          // not leak — clear them. API keys are never synced, so this account
          // has no keys on this machine yet; nudge the user to enter them
          // UNLESS the wizard is about to open (p === null), which collects
          // keys itself. (UE's live config is wiped on the way OUT — sign-out /
          // reset — not here, so a fresh login doesn't flash a reset.)
          let hadKeys = false;
          try { hadKeys = !!(await window.electronAPI?.apiKeysGet?.()); } catch { /* ignore */ }
          try { await window.electronAPI?.apiKeysClear?.(); } catch { /* ignore */ }
          clearLocalChatHistory();
          setSelectedInstanceId(BASE_INSTANCE_ID);
          if (hadKeys || p !== null) setApiKeysNotice(true);
        }

        // Restore the roster to match the signed-in account. The roster now
        // lives in the cloud blob (everything but API keys follows the
        // account), so cloud wins: hydrate it when present. Otherwise, if the
        // machine just changed hands, wipe the prior owner's roster back to
        // base Grace. Either way, suppress the resulting change from echoing
        // straight back up — we just read it from the cloud.
        if (p?.roster && Array.isArray(p.roster) && p.roster.length > 0) {
          suppressRosterPushRef.current = true;
          hydrateStack(p.roster);
        } else if (ownerChanged) {
          suppressRosterPushRef.current = true;
          resetStack();
        }

        // Same rule for the room: cloud wins when it has one, and a machine
        // changing hands drops back to stock rather than keeping the previous
        // owner's lighting. The apply effect pushes whatever lands here to UE.
        if (p?.environment) {
          suppressEnvPushRef.current = true;
          hydrateEnvironment(p.environment);
        } else if (ownerChanged) {
          suppressEnvPushRef.current = true;
          resetEnvironment();
        }

        // RE-DRIVE THE LIVE CHARACTER. Restoring the roster changes the saved
        // look of a character that is ALREADY on screen, and hydrating React
        // state does not touch UE: it spawned before sign-in wearing the
        // defaults, and it keeps wearing them. That is the "I have to refresh
        // after signing in for the clothes to be right" bug; a reload worked
        // only because the whole apply pipeline re-runs at mount, by which
        // point the roster is correct.
        //
        // No characterReady fires here (nothing respawned), so this mirrors
        // the on-target reconcile's re-assert order: identity, body, the
        // outfit, then colours (a colour sent ahead of the groom re-apply is
        // discarded with the old groom). The environment re-applies through its own effect
        // when hydrateEnvironment lands above.
        const restoredRoster = (p?.roster && Array.isArray(p.roster)) ? p.roster : null;
        if (restoredRoster && restoredRoster.length > 0) {
          const wantId = selectedInstanceIdRef.current;
          const live = restoredRoster.find((i) => i?.id === wantId)
            ?? restoredRoster.find((i) => i?.id === BASE_INSTANCE_ID)
            ?? restoredRoster[0];
          if (live) {
            emitApplyIdentityRef.current?.(live);
            emitBodyBlendsRef.current?.(live);
            void Promise.resolve(applyInstanceWardrobeRef.current?.(live.wardrobe, live.agentId, { instance: live }))
              .then(() => {
                emitEyeColorRef.current?.(live.wardrobe);
                scheduleAppearanceResendRef.current?.(live.wardrobe);
              });
          }
        }

        // Record ownership in BOTH the durable main-process store (authoritative)
        // and localStorage (legacy mirror) so the marker can't desync from the
        // keys it guards.
        try { await window.electronAPI?.setLocalOwner?.(accountId); } catch { /* ignore */ }
        try { localStorage.setItem(LOCAL_ACCOUNT_KEY, accountId); } catch { /* ignore */ }

        // Seed the cloud with this account's local roster when the cloud
        // profile predates roster-sync (an account onboarded before the roster
        // was folded into the blob). Best-effort, version-less; cheap no-op
        // for fresh accounts (just base Grace).
        if (p && (!p.roster || !p.environment) && authToken) {
          void requestSettingsPush(
            { ...p, roster: stackRef.current, environment: envRef.current },
            authToken,
            accountId,
          );
        }

        // Restore chat history for the signed-in account (cloud wins, like the
        // roster). On owner change the prior owner's local chat was already
        // wiped above; either way bump the reload nonce so the mounted
        // conversation re-reads localStorage, and suppress the resulting change
        // from echoing back up to the cloud.
        const cloudChat = await fetchCloudChat(authToken);
        if (cancelled) return;
        if (!ownerChanged && isChatDirty()) {
          // Local turns the cloud never acknowledged: merge them over the
          // cloud copy and push, instead of letting the cloud wipe them.
          const merged = mergeChat(gatherLocalChat(), cloudChat);
          suppressChatPushRef.current = true;
          restoreLocalChat(merged);
          setChatReloadNonce((n) => n + 1);
          void pushCloudChat(authToken, merged);
        } else if (cloudChat && Object.keys(cloudChat).length > 0) {
          suppressChatPushRef.current = true;
          restoreLocalChat(cloudChat);
          setChatReloadNonce((n) => n + 1);
        } else if (ownerChanged) {
          suppressChatPushRef.current = true;
          setChatReloadNonce((n) => n + 1);
        }

        // Just record the resolved profile; the onboarding-visibility effect
        // below decides whether to open/close the wizard. Normalize the
        // user's name to first name only (Gmail sign-in hands us the full
        // name) so the greeting + Grace's voice (via synced profile) address
        // them by first name everywhere.
        setProfile(p && p.name ? { ...p, name: firstName(p.name) } : p);
      } catch (err) {
        if (cancelled) return;
        console.warn('[profile] reconcile failed', err);
        setProfile(null); // fail-soft → onboarding effect opens the wizard
      }
    })();
    return () => { cancelled = true; };
  }, [connectionState, authToken, authUser, resetStack, hydrateStack]);

  // Onboarding visibility. Login now lives INSIDE the wizard, so the wizard
  // opens whenever the user isn't fully set up — not signed in OR signed in
  // without a profile — and closes once they are. Manual 'edit' opens (pencil
  // / /onboard) are left untouched. This replaces the old SignInScreen gate.
  useEffect(() => {
    if (authToken === undefined) return;            // auth still resolving
    if (!authToken) {
      // Not signed in → first-run wizard (welcome + login steps).
      setWizardMode((m) => (m === null ? 'first' : m));
      return;
    }
    if (profile === undefined) return;              // reconcile still resolving
    if (profile === null) {
      setWizardMode((m) => (m === null ? 'first' : m));
    } else {
      // Fully set up → close the first-run wizard (don't disturb 'edit').
      setWizardMode((m) => (m === 'first' ? null : m));
    }
  }, [authToken, profile]);

  // A signed-in session unlocks the post-login UI (chat dock, chat pane,
  // widgets). Onboarding (incl. login) runs over the stream before this.
  const hasSession = !!authToken;
  // Onboarding is "done" once a profile is saved (and we're not sitting in the
  // blocking first-run wizard). The ambient widgets stay disabled until then —
  // they're useless without the user's profile (timezone, city, interests) and
  // shouldn't distract during first-run setup. Reopening onboarding to edit
  // keeps them enabled (profile already exists).
  const onboardingComplete = !!profile && wizardMode !== 'first';
  // Custom widgets: soul is the source of truth on this Mac; the account
  // keeps a copy of the active specs (glance.custom) so another Mac can
  // restore them on first sight. Drafts stay local until kept.
  const refreshCustomWidgets = useCallback(async () => {
    let list = await listCustomWidgets();
    const prefs = readGlancePrefs(profileRef.current?.glance);
    const saved = prefs.custom ?? [];
    if (!customRestoredRef.current && profileRef.current) {
      customRestoredRef.current = true;
      const have = new Set(list.map((w) => w.spec.id));
      const missing = saved.filter((s) => !have.has(s.id));
      if (missing.length > 0) {
        await Promise.all(missing.map((s) => restoreCustomWidget(s)));
        list = await listCustomWidgets();
      }
    }
    setCustomWidgets(list);
    const mirror = list.filter((w) => w.spec.status === 'active').map((w) => specForAccount(w.spec));
    if (profileRef.current && JSON.stringify(mirror) !== JSON.stringify(saved)) {
      handleGlanceChange({ ...prefs, custom: mirror });
    }
  }, [handleGlanceChange]);
  useEffect(() => {
    if (!onboardingComplete) return undefined;
    void refreshCustomWidgets();
  }, [onboardingComplete, refreshKey, refreshCustomWidgets]);
  // The slow beat only keeps the column current, so it sleeps while the
  // window is hidden and catches up on return (hooks/useVisibleInterval).
  useVisibleInterval(() => { void refreshCustomWidgets(); }, 60_000, onboardingComplete);

  // Keeps soul's stocks cache warm for the chat model's get_cached_stocks
  // tool even when the stocks glance is not in the column (soul serves the
  // cache for an hour, so most of these are local reads). The result used
  // to feed a day-change badge that no longer exists, so nothing here is
  // drawn; it sleeps while the window is hidden and catches up on return.
  const stocksLive = connectionState === 'connected';
  useEffect(() => { if (stocksLive) void getStocks(); }, [stocksLive]);
  useVisibleInterval(() => { void getStocks(); }, 60_000, stocksLive);

  const handleClearMemory = useCallback(() => {
    if (memory.turns.length === 0) return;
    memory.clear();
  }, [memory]);

  // Toggle a sheet open/closed. The wardrobe rail icon is special , 
  // it doesn't open a sheet; it flips the full-screen customization
  // mode on, which hides the rest of the UI. Every other key uses
  // the normal sheet flow.
  const handleToggleWidget = useCallback((key: SheetKey) => {
    // Widgets (ambient panels + wardrobe) are locked until onboarding is done,
    // so slash commands / keyboard / the rail can't open them early.
    if (!onboardingComplete) return undefined;
    if (key === 'wardrobe') {
      // Force the chat pane closed so the customization overlay
      // spans the whole workspace, not the pre-shrunk window.
      setActiveWidget(null);
      setChatPaneOpen(false);
      // Opens on the hair pane, which is a close-up pane; reset so entry frames
      // close instead of inheriting the last session's pane framing for a frame.
      setCustomizeCloseUp(true);
      setCustomizationActive(prev => !prev);
      return;
    }
    setActiveWidget(prev => (prev === key ? null : key));
  }, [onboardingComplete]);

  const handleCloseSheet = useCallback(() => setActiveWidget(null), []);
  // Cancel is try-on behavior: everything reverts. Dropping the preview falls
  // the effect back to whatever the instance last saved.
  const handleExitCustomization = useCallback(() => {
    setCustomizationActive(false);
    setEffectPreview(null);
  }, []);

  // Programmatic customization entry (fresh-generation landing): same setup
  // the widget-rail toggle performs.
  const openCustomization = useCallback(() => {
    setActiveWidget(null);
    setChatPaneOpen(false);
    setCustomizeCloseUp(true);
    setCustomizationActive(true);
  }, []);
  openCustomizationRef.current = openCustomization;

  // COMMUNITY stage tasks. Both need the character on stage and nothing else
  // open, with the camera settled on its resting shot, because the picture is
  // taken from the live stage:
  //   share  : after a new import is named, voiced and dressed, or "Share" in
  //            Community. Opens the Share sheet with the picture.
  //   retake : "New picture" on a published character. Uploads it and goes
  //            back to Community, Yours.
  useEffect(() => {
    if (!stageTask || !authToken) return;
    if (customizationActive || setupFor || shareFor || addPickerOpen || communityOpen) return;
    if (currentInstance?.id !== stageTask.instanceId || stageReadyFor !== stageTask.instanceId) return;
    const inst = currentInstance;
    const task = stageTask;
    // Only the wait is cancellable. Once the capture starts it runs to the
    // end: clearing the task re-runs this effect, and a cleanup that also
    // cancelled the capture would swallow what it was about to open.
    const t = window.setTimeout(async () => {
      if (task.kind === 'share') {
        if (!canShare(inst) || inst.sharedListingId) { setStageTask(null); return; }
        const thumb = await captureCharacterThumb();
        let voiceName: string | undefined;
        if (thumb && inst.voice) {
          try { voiceName = (await listCustomVoices()).find((v) => v.slug === inst.voice)?.name; } catch { /* name is optional */ }
        }
        if (thumb) setShareFor({ instanceId: inst.id, thumb, voiceName });
        setStageTask(null);
        return;
      }
      const thumb = await captureCharacterThumb();
      let notice = 'The picture could not be taken. Try again.';
      if (thumb && task.listingId) {
        try {
          await replaceListingThumb(authToken, task.listingId, thumb);
          notice = `New picture saved for ${inst.name?.trim() || 'your character'}.`;
        } catch (e) {
          notice = e instanceof Error ? e.message : notice;
        }
      }
      setStageTask(null);
      setCommunityNotice(notice);
      setCommunityTab('yours');
      setCommunityOpen(true);
    }, 1600);
    return () => window.clearTimeout(t);
  }, [stageTask, authToken, customizationActive, setupFor, shareFor, addPickerOpen, communityOpen, currentInstance, stageReadyFor]);

  // Add a community character: download its package and voice, import the
  // package through the normal Unreal import, clone the voice through soul,
  // and set it up the way its creator had it. It skips the naming setup: the
  // listing already carries name, personality and voice.
  const installCommunityCharacter = useCallback(async (listing: Listing, onStep: (words: string) => void) => {
    if (!authToken) throw new Error('Sign in to add community characters.');
    onStep('Downloading');
    const files = await downloadListingFiles(authToken, listing);
    onStep('Bringing them in');
    const api = window.electronAPI?.identity;
    if (!api?.importUnreal) throw new Error('This build cannot import characters.');
    const res = await api.importUnreal({ localId: `ue_${Date.now().toString(36)}`, path: files.packagePath });
    if (!res.ok || !res.dnaPath) throw new Error(res.error || 'The character file would not import.');
    let voice: string | undefined;
    if (files.voice) {
      onStep('Learning their voice');
      voice = (await cloneVoice(listing.setup.voiceName || listing.name, files.voice, 'voice.wav')).slug;
    }
    const id = addInstance(UNIFIED_AGENT.agentId);
    setInstanceIdentity(id, {
      dnaPath: res.dnaPath, blobPath: '', baseColorPath: res.baseColorPath, jointsPath: res.jointsPath, normalPath: res.normalPath,
      groomsDir: res.grooms && res.grooms.length ? res.groomsDir : undefined,
      bodyAxes: res.bodyAxes ?? listing.setup.bodyAxes,
    });
    setInstancePersona(id, {
      name: listing.name, vibe: listing.setup.vibe, voice, voiceFrom: voice ? undefined : listing.setup.voiceFrom,
    });
    if (listing.setup.wardrobe) setInstanceWardrobe(id, listing.setup.wardrobe);
    setInstanceCommunity(id, { fromListingId: listing.id });
    setSelectedInstanceId(id);
    setAddPickerOpen(false);
    setCommunityOpen(false);
    // Selecting is not switching: bring them on stage, as picking a catalog
    // character does. characterReady then applies identity, grooms and outfit.
    switchUeToAgent(UNIFIED_AGENT.agentId, 1, listing.setup.wardrobe ?? null);
  }, [authToken, addInstance, setInstanceIdentity, setInstancePersona, setInstanceWardrobe, setInstanceCommunity, switchUeToAgent]);

  const isConnected = connectionState === 'connected';
  // Presence (src/voice/presence.ts): her listening sounds and reactions at your mid-turn pauses, a thinking sound
  // when a reply is slow to start, a hello when voice mode turns on. Clips go to the character like a reply but stay
  // out of the chat history and the transcript, and never hold the mic gate.
  // Web renderer: engine garbage collection at the moments that leave the hair unshaded (src/webEngine/settleGC.ts).
  useEffect(() => {
    if (!pixelStreaming) return undefined;
    return startSettleGC((d) => pixelStreaming.emitUIInteraction(d));
  }, [pixelStreaming]);
  const presenceCharRef = useRef<string | null>(null);
  presenceCharRef.current = persona.id ?? null;
  useEffect(() => {
    if (!pixelStreaming) return;
    configurePresence({
      characterId: () => presenceCharRef.current,
      isAISpeaking: () => isAISpeakingRef.current,
      dispatch: (job) => {
        pixelStreaming.emitUIInteraction({
          EventType: 'respond_with_mood_server',
          JobId: job.id,
          Mood: job.mood ?? 'neutral',
          Response: toBase64(job.response ?? ''),
          Behavior: job.behavior ?? '',
          Timestamp: new Date().toISOString(),
        });
        void fetch(`${getSoulBaseUrl()}/broadcast/${job.id}`, { method: 'POST' }).catch(() => {});
      },
    });
  }, [pixelStreaming]);
  useEffect(() => { presenceOnState(voice.state); }, [voice.state]);
  useEffect(() => {
    if (voice.state !== 'trailing') return;
    presenceOnPause(voice.silence.elapsedMs, voice.silence.requiredMs, `${streaming.committed} ${streaming.tentative}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice.state, voice.silence.elapsedMs, voice.silence.requiredMs]);
  const wasListeningRef = useRef(false);
  useEffect(() => {
    if (voice.isListening && !wasListeningRef.current) presenceGreet();
    wasListeningRef.current = voice.isListening;
  }, [voice.isListening]);

  // Keeps the live speech model warm while its setting is on (soul is up once the engine is connected).
  useLiveSpeechWarmer(isConnected);

  // Passthrough bridge. While in passthrough mode + connected, subscribe
  // to soul's /passthrough/ws and render every pushed speak through the
  // no-LLM /speak endpoint (with THIS renderer's onboarding voice + BYOK
  // keys), dispatching each finished job to UE exactly like a chat turn.
  // Re-dials on a soul respawn (subscribeSoulPorts bumps portEpoch, which
  // is folded into connectionState upstream, so the effect re-runs on
  // reconnect). persona.voices is read per-speak inside the bridge so an
  // agent switch mid-session voices the new character.
  const personaVoicesRef = useRef(persona.voices);
  personaVoicesRef.current = persona.voices;
  // Refs so live talkativeness/mute changes take effect without restarting
  // the bridge (which would drop + redial the WS).
  const passthroughPrefsRef = useRef(passthroughPrefs);
  passthroughPrefsRef.current = passthroughPrefs;
  // Ready = signed in (authToken) AND onboarded (profile). The shim gates on
  // this so the agent isn't told "spoken" while the app is on the sign-in /
  // setup screen (where /speak can't render , no keys). Reported over the WS.
  const passthroughReady = !!authToken && !!profile;
  const passthroughBridgeRef = useRef<{ stop: () => void; reportReady: (r: boolean) => void } | null>(null);
  // Read through a ref, like getVoices/getPrefs above. dispatchChatResult is a
  // useCallback keyed on `memory`, so it gets a fresh identity after EVERY
  // turn , having it in the dep array below tore down and re-dialled the WS
  // constantly, which dropped the pending speak queue and (before soul made
  // the agent sticky) wiped the "Connected to <agent>" label on each flap.
  const dispatchChatResultRef = useRef(dispatchChatResult);
  dispatchChatResultRef.current = dispatchChatResult;
  useEffect(() => {
    if (!passthrough || !isConnected || !pixelStreaming) return undefined;
    const bridge = startPassthroughBridge({
      onRendered: (result) => { dispatchChatResultRef.current(result); },
      getVoices: () => personaVoicesRef.current,
      getPrefs: () => passthroughPrefsRef.current,
      getReady: () => (!!authTokenRef.current && !!profileRef.current),
      onAgent: (a) => setPassthroughAgent(a),
    });
    passthroughBridgeRef.current = bridge;
    return () => { bridge.stop(); passthroughBridgeRef.current = null; setPassthroughAgent(null); };
  }, [passthrough, isConnected, pixelStreaming]);

  // Voice input and passthrough are mutually exclusive: in passthrough the
  // user's coding agent drives the avatar (the app does no inference of its
  // own), so a hot mic makes no sense , and its accent border + halo
  // (voiceActive) would otherwise linger over the composer even after exiting
  // passthrough. Stop any active voice/streaming the moment passthrough turns
  // on; the guards make repeat runs a no-op.
  useEffect(() => {
    if (!passthrough) return;
    if (voice.isListening) void voice.stop();
    if (streaming.isActive) { streaming.stop(); streaming.reset(); }
  }, [passthrough, voice, streaming]);
  // Re-report readiness if the user signs in / finishes onboarding while a
  // passthrough session is already open (bridge stays connected).
  useEffect(() => {
    passthroughBridgeRef.current?.reportReady(passthroughReady);
  }, [passthroughReady]);

  // Reminder alerts (hooks/useReminderAlerts): a heads-up notification
  // before a timed reminder, then at its time a notification and a line
  // from the character, written by the user's model in this persona's
  // voice and played like a chat reply, so it lands in the chat pane and
  // can be answered ("push it back an hour"). Speech waits for a quiet
  // moment: stream up, no reply in flight or playing, no tool run, and not
  // in passthrough, where the external agent owns the voice.
  const isSendingRef = useRef(isSending);
  isSendingRef.current = isSending;
  const isConnectedRef = useRef(isConnected);
  isConnectedRef.current = isConnected;
  const passthroughModeRef = useRef(passthrough);
  passthroughModeRef.current = passthrough;
  const personaPromptRef = useRef(persona.prompt);
  personaPromptRef.current = persona.prompt;
  useReminderAlerts({
    enabled: !!authToken && !!profile && wizardMode !== 'first',
    reminders,
    canSpeak: () => isConnectedRef.current && !isSendingRef.current && !isAISpeakingRef.current
      && escalationIntervalRef.current === null && !passthroughModeRef.current,
    speak: async (reminder, minutesLate) => {
      const result = await announceReminderViaSoul(reminder.id, {
        minutesLate,
        systemExtension: personaPromptRef.current,
        voices: personaVoicesRef.current,
      });
      dispatchChatResultRef.current(result);
      return Number((result as { duration?: unknown }).duration ?? 0);
    },
    // Called later, from a click, so the handler declared further down is set.
    onNotificationClick: () => { if (activeWidget !== 'reminders') handleToggleWidget('reminders'); },
  });

  // Dev control center (electron/controlWindow.ts): descriptors it sends (body clips, neck posture, camera) go to the
  // character through this window's connection, native stream or in-page web engine alike.
  useEffect(() => {
    if (!import.meta.env.DEV || !pixelStreaming) return undefined;
    return window.electronAPI?.control?.onUE((d) => {
      // Talk test: speak a line with a mood through the normal speech path (TTS + lipsync + expression).
      if (d.__control === 'speak' && typeof d.text === 'string' && d.text.trim()) {
        void speakViaSoul(d.text.trim().slice(0, 600), {
          mood: typeof d.mood === 'string' ? d.mood : undefined,
          voices: personaVoicesRef.current,
        }).then((r) => dispatchChatResultRef.current(r)).catch((e) => console.warn('[control] talk test failed', e));
        return;
      }
      if (d.__control) return;
      pixelStreaming.emitUIInteraction({ ...d, Timestamp: new Date().toISOString() });
    });
  }, [pixelStreaming]);

  // Body-idle resync. A renderer refresh/crash tears down the stream
  // session and the fresh one starts on the default body-idle loop,
  // while soul still holds the real rotation state ("we lose the
  // context of where we were"). On every (re)connect, ask soul where
  // the rotation is and re-dispatch it. GET /body/idle never advances
  // the rotation, so reconnect storms are harmless.
  useEffect(() => {
    if (!isConnected || !pixelStreaming) return undefined;
    let cancelled = false;
    void (async () => {
      const body = await fetchCurrentBodyIdle();
      if (!cancelled && body) {
        dispatchBodyToUE(pixelStreaming, body);
      }
    })();
    return () => { cancelled = true; };
  }, [isConnected, pixelStreaming]);

  // Idle micro-expression driver. Fires POST /idle on a jittered
  // timer (~30-50s mean) to keep Grace alive when the user isn't
  // talking. UnClaw is the canonical idle driver, soul refuses /idle
  // without an explicit llm_model in the body, which `fireIdle` pulls
  // from the user's apiKeys (the SAME model + key chat uses).
  //
  // Gates (matching soul's own short-circuits + a couple renderer-side
  // gates that soul can't observe):
  //   * stream not connected        , pointless, no UE to render to
  //   * isSending                   , chat in flight
  //   * isAISpeakingRef             , Grace is still mid-reply
  //   * voice listening             , user is talking; idle would
  //                                     compete for audio focus
  //   * wizardMode                  , onboarding overlay is up
  //
  // Soul itself also refuses to fire when no /ws clients are
  // connected, when a chat is in flight, when audio is still playing
  // (`_speaking_until_ts`), or when escalation is running, so any
  // race we miss client-side gets caught server-side too.
  useEffect(() => {
    if (!isConnected) return undefined;
    if (wizardMode) return undefined;
    let cancelled = false;
    let timerId: number | null = null;
    // Re-checks soul's /settings every tick. The portal's slider /
    // pause button mutate that registry, and this is how UnClaw obeys
    // them without a separate poll loop. Lag is bounded by the current
    // tick interval (worst case ~one period after a change).
    const PAUSE_REPOLL_MS = 8_000;        // recheck while paused/disabled
    const DEFAULT_PERIOD_S = 37;          // mirror of soul's default
    const tick = async () => {
      if (cancelled) return;
      // Pull idle config from soul each tick. Network failures fall
      // back to the default period so a flaky soul doesn't freeze idle.
      let periodS = DEFAULT_PERIOD_S;
      let paused = false;
      try {
        const r = await fetch(`${getSoulBaseUrl()}/settings`);
        if (r.ok) {
          const s = await r.json();
          if (typeof s.idle_period_s === 'number') periodS = s.idle_period_s;
          if (typeof s.idle_paused === 'boolean')  paused = s.idle_paused;
        }
      } catch { /* soft-fail to defaults */ }
      const enabled = !paused && periodS > 0;
      const ok = enabled
        && !isSending
        && !isAISpeakingRef.current
        && !voice.isListening
        && !escalating;
      if (ok) {
        try {
          const idleRes = await fireIdle();
          // Body idle rotation rides the idle response (captured mode).
          if (idleRes?.body && pixelStreaming) {
            dispatchBodyToUE(pixelStreaming, idleRes.body);
          }
        } catch { /* fireIdle soft-fails */ }
      }
      if (cancelled) return;
      // When idle is disabled (paused or period=0) we still cycle, on a
      // shorter cadence, so a "resume" on the portal propagates fast.
      // When enabled, jitter [0.67x .. 1.34x] off the configured mean
      // (matches soul's old portal-side jitter formula and avoids a
      // metronome feel).
      const wait = enabled
        ? periodS * 1000 * (0.67 + Math.random() * 0.67)
        : PAUSE_REPOLL_MS;
      timerId = window.setTimeout(tick, Math.max(3_000, wait));
    };
    // First fire after a small initial delay so a cold app boot
    // isn't immediately punctuated by an idle expression.
    timerId = window.setTimeout(tick, 8_000);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isConnected, wizardMode, isSending, voice.isListening, escalating]);

  // "Reconnecting…" shows whenever we're not in the connected state.
  // The loading screen takes over for the very first connect, so we
  // gate this on `connectionState !== 'connecting'` to avoid stacking
  // the banner on top of the logo while the socket is still warming up.
  const showReconnecting = connectionState !== 'connected'
    && connectionState !== 'connecting';

  // Push-to-talk: hold spacebar -> stream voice -> release -> the
  // dictated text stays in the textarea past wherever the user was.
  //
  // Activation contexts:
  //   * Outside any text field: voice activates immediately on the
  //     first non-repeat keydown.
  //   * Inside a text field (textarea/input): the first few spaces
  //     type normally so a SINGLE-press space remains a literal space.
  //     Once the OS auto-repeat hits LONG_HOLD_REPEATS, voice
  //     activates AND we strip the run of trailing spaces the user
  //     just typed (so they don't end up in the prompt).
  //
  // Behavior:
  //   * Voice DOES NOT swap the textarea for a separate view. The
  //     textarea remains the surface; partial transcriptions drive
  //     setText() on every update so words appear past the user's
  //     baseline content (snapshot at activation time).
  //   * Successive activations APPEND naturally, baseline gets
  //     promoted on each finalize so the next press starts from the
  //     end of what was just dictated.
  //   * Window focus is required: an out-of-focus app won't grab
  //     spacebar (the listener wouldn't fire then anyway, but we
  //     belt-and-suspender it with document.hasFocus()).
  //   * Disabled while the continuous-voice button is on, it owns
  //     the mic and runs its own activation loop.
  useEffect(() => {
    if (!isConnected || !hasSession) return undefined;

    const LONG_HOLD_REPEATS = 8;     // ~250 ms at typical 30 Hz auto-repeat
    let repeatCount = 0;

    const isTextTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      return target.isContentEditable;
    };

    const startVoice = (fromTextField: boolean) => {
      if (pushHeldRef.current) return;
      if (voice.isListening) return;
      pushHeldRef.current = true;
      // Strip the run of literal spaces the OS auto-repeated into the
      // textarea while we were detecting the hold. Critical: do it
      // SYNCHRONOUSLY by reading the text now, computing the stripped
      // version, AND mirroring it into the textarea, if we just call
      // a strip method on the InputBar the React setMessage is async
      // and getText() in the next line still returns the un-stripped
      // value. That bug was leaving 8+ trailing spaces in the
      // baseline, which then survived the next finalize.
      let baseline = inputBarRef.current?.getText() ?? '';
      if (fromTextField) {
        const stripped = baseline.replace(/[ \t]+$/u, '');
        if (stripped !== baseline) {
          inputBarRef.current?.setText(stripped);
          baseline = stripped;
        }
      }
      voiceBaselineRef.current = baseline;
      void streaming.start('push').catch((err) => {
        pushHeldRef.current = false;
        console.warn('[push-to-talk] start failed', err);
      });
    };

    const onDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Only act when the app actually has OS-level focus. Without
      // this guard, OS-level keystroke routing in Electron windows
      // can occasionally fire keydown for background windows on
      // some configurations.
      if (!document.hasFocus()) return;

      const inText = isTextTarget(e.target);

      if (e.repeat) {
        repeatCount += 1;
        if (inText && !pushHeldRef.current && repeatCount >= LONG_HOLD_REPEATS) {
          e.preventDefault();
          startVoice(true);
          return;
        }
        if (pushHeldRef.current) {
          // Hold continues, swallow further auto-repeat spaces.
          e.preventDefault();
        }
        return;
      }

      // Initial keydown (no repeat yet).
      repeatCount = 0;
      if (inText) {
        // Let the first space type normally. Voice activation
        // requires the user to keep holding past LONG_HOLD_REPEATS.
        return;
      }
      // Outside text fields: activate immediately.
      e.preventDefault();
      startVoice(false);
    };

    const onUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      repeatCount = 0;
      if (!pushHeldRef.current) return;
      pushHeldRef.current = false;
      e.preventDefault();
      void (async () => {
        const baseline = voiceBaselineRef.current;
        const promote = (text: string) => {
          const trimmed = text.trim();
          const sep =
            baseline.length > 0 && trimmed.length > 0 && !baseline.endsWith(' ')
              ? ' '
              : '';
          const next = trimmed ? `${baseline}${sep}${trimmed}` : baseline;
          inputBarRef.current?.setText(next);
          voiceBaselineRef.current = next;
        };
        try {
          const finalText = await streaming.finalize();
          await streaming.stop();
          promote(finalText);
        } catch (err) {
          // Network died, server crashed, etc. Salvage whatever was
          // last successfully partial-transcribed so the user keeps
          // their words instead of having the textarea snap back to
          // the pre-voice baseline.
          const salvaged = streaming.committed.trim();
          console.warn(
            `[push-to-talk] finalize failed; salvaged ${salvaged.length} chars`,
            err,
          );
          promote(salvaged);
          await streaming.stop().catch(() => undefined);
        } finally {
          inputBarRef.current?.focus();
        }
      })();
    };

    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [isConnected, hasSession, streaming, voice.isListening]);

  // Drive the textarea live as streaming partials arrive. The textarea
  // (`message`) holds ONLY the committed portion; the unconfirmed tail is drawn
  // separately as a dim ghost by the InputBar mirror (via the `tentative` prop
  // above), so committed never renders twice — the bug that got the tail pulled
  // the first time. This effect stays committed-only on purpose.
  useEffect(() => {
    if (!streaming.isActive) return;
    const baseline = voiceBaselineRef.current;
    // trimStart on the committed string, defensive: tokenizer
    // decoders sometimes emit a leading whitespace that survives the
    // server-side .strip() (e.g. NBSP). Stripping client-side too
    // ensures the textarea never starts with whitespace.
    const c = streaming.committed.trim().replace(/^\s+/u, '');
    if (!c) {
      inputBarRef.current?.setText(baseline);
      return;
    }
    const sep =
      baseline.length > 0 && !baseline.endsWith(' ') ? ' ' : '';
    inputBarRef.current?.setText(`${baseline}${sep}${c}`);
  }, [streaming.isActive, streaming.committed]);

  // Save handler, fires finalizeClothing to UE, persists to soul,
  // mirrors into local profile state so the next entry into
  // customization sees the new values as `initial`, then exits the
  // mode (which separately fires wardrobeModeOff via the lifecycle
  // effect).
  const handleSaveWardrobe = useCallback((settings: WardrobeSettings) => {
    emitWardrobeDescriptor({ EventType: 'finalizeClothing' });
    // The ENVIRONMENT (backdrop + key light + post effect) is GLOBAL, not
    // per-instance: split those fields out to the global environment store and
    // strip them from the instance wardrobe so a character swap never changes
    // the room or grade. Both overlays inherit the current globals through their
    // `initial` (spread below), so these keys round-trip unchanged unless the
    // user touched them — writing them back is idempotent. `hairStrands` is
    // dropped entirely (the strands control was removed).
    const {
      bgColorHex, bgColorIndex, bgGlow,
      lightingAngle, lightIntensity, accentColorHex, accentColorIndex,
      effectId, effectStrength,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      hairStrands: _dropStrands,
      ...instanceSettings
    } = settings;
    setEnvironment({
      bgColorHex, bgColorIndex, bgGlow,
      lightingAngle, lightIntensity, accentColorHex, accentColorIndex,
      effectId, effectStrength,
    });
    // Persist the rest to the INSTANCE being customized (the live one).
    // wardrobeTargetRef tracks the selected real instance, so this is
    // stale-free and lands on the right roster slot.
    setInstanceWardrobe(wardrobeTargetRef.current, instanceSettings);
    setCustomizationActive(false);
    // The effect is persisted now, so the preview has nothing left to add;
    // dropping it hands the grade back to the saved value with no flicker.
    setEffectPreview(null);
  }, [emitWardrobeDescriptor, setInstanceWardrobe, setEnvironment]);

  // wardrobeModeOn / wardrobeModeOff are now owned entirely by
  // CustomizationOverlay, which toggles them per active view (off in the hair
  // detail, on elsewhere) and drops to off on unmount/close. App no longer
  // fires them, so the two don't race across AnimatePresence's delayed unmount.

  // Active sheet content. App owns the routing so the SheetPanel
  // doesn't need to know about the data layer.

  return (
    <div className="relative flex-1 min-h-0 overflow-hidden">
      {/* Another surface holds the stream. Covers the entire app (the native
          traffic lights sit above web content regardless, so they stay
          usable). Rendered first at the top level so no later sibling's
          stacking context can trap it behind the chrome. */}
      <StreamLeaseOverlay />
      {/* Tool approvals: above every overlay so a request made from the
          Chrome panel is still answerable here. */}
      <ApprovalPrompt />
      {/* The stage: everything that belongs to the streamed character.
          Opening the chat pane no longer takes any of it, the window grows
          to the right instead, so the stage holds its size and nothing in
          it moves (see `stageBox`). The Titlebar + SignInScreen + ChatPane
          sit OUTSIDE this wrapper so they keep their full-window framing. */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          ...stageBox,
        }}
      >
      <StreamView
        videoParentRef={videoParentRef}
        connectionState={connectionState}
      />

      {/* Post effects, graded over the stream. Mounted for the whole session,
          not just while customizing: the effect is part of how she looks. The
          in-flight preview wins over the saved value so dragging the strength
          slider is instant. */}
      <StreamEffects
        effectId={effectPreview?.effectId ?? environment.effectId}
        strength={effectPreview?.effectStrength ?? environment.effectStrength}
      />

      {/* Video call self-view, bottom-right of the stage; slides with the chat pane. */}
      <VideoCallSelfView active={videoCall && camera.active} videoRef={camera.videoRef} />

      {/* Customization mode, full-screen overlay anchored to the
          workspace wrapper, so it shares Grace's framing. Every other
          chrome element below fades out while it's mounted. Rendered
          OUTSIDE the `isConnected && hasSession` gate so it doesn't
          unmount when the stream blips and the cleanup effect can
          properly fire wardrobeModeOff. */}
      <AnimatePresence>
        {customizationActive && (
          // One unified customization surface for every character. It resolves
          // its own wardrobe from the active agent id: custom-pipeline builds
          // get the full catalog (34 hair / 18 brows / 6 lashes + body); the
          // base six get their restricted set (own hair, shared clothing, no
          // brows/lashes, no body). See wardrobeForAgent in catalog.ts.
          <CustomWardrobe
            key="custom-wardrobe"
            agentId={activeAgentId}
            skins={skins}
            activeSkin={currentInstance?.identity?.baseColorPath ?? null}
            onPickSkin={(pathStr) => {
              // Skins only exist for custom characters, which always carry an
              // identity; without one there is nothing to re-assert (spreading
              // an empty object here used to type-launder a dnaPath-less
              // identity into the store).
              if (!currentInstance?.identity) return;
              setInstanceIdentity(currentInstance.id, {
                ...currentInstance.identity,
                baseColorPath: pathStr,
              });
              emitApplyIdentityRef.current?.({
                ...currentInstance,
                identity: { ...currentInstance.identity, baseColorPath: pathStr },
              } as typeof currentInstance);
            }}
            onRegenSkin={async () => {
              // The identity's own folder name is its localId, so the new
              // texture lands beside the .dna it belongs to.
              const identity = currentInstance?.identity;
              const id = identity?.sessionId
                ?? identity?.dnaPath?.split('/Identity/')[1]?.split('/')[0];
              const api = window.electronAPI?.identity;
              if (!identity || !id || !api?.regenBasecolor) return false;
              const res = await api.regenBasecolor({ localId: id });
              if (res.skins) setSkins(res.skins);
              if (!res.ok || !res.baseColorPath) return false;
              // Re-send the identity with the new texture. The descriptor is a
              // superset, so this re-asserts the whole face rather than needing
              // a basecolor-only path in UE.
              setInstanceIdentity(currentInstance!.id, {
                ...identity,
                baseColorPath: res.baseColorPath,
              });
              emitApplyIdentityRef.current?.({
                ...currentInstance!,
                identity: { ...identity, baseColorPath: res.baseColorPath },
              } as typeof currentInstance);
              return true;
            }}
            initial={{
              ...(currentInstance?.wardrobe ?? {}),
              // The sliders open on the body she is actually wearing (an import's
              // solved body, a photo's read), not on zero: they save ALL axes at
              // once, so starting from zero would flatten her on the first drag.
              blendAxes: resolveBlendAxes({
                gender: currentInstance?.identity?.gender, build: currentInstance?.identity?.build,
                bodyAxes: currentInstance?.identity?.bodyAxes, saved: currentInstance?.wardrobe?.blendAxes,
              }),
              // Environment (backdrop + light + effect) is GLOBAL: overlay the
              // current globals so the pane opens on them, not on any stale
              // per-instance copy left in the wardrobe blob.
              ...environment,
            }}
            onEmit={emitWardrobeDescriptor}
            onSave={handleSaveWardrobe}
            onCancel={handleExitCustomization}
            onEffect={setEffectPreview}
            onCloseUpChange={setCustomizeCloseUp}
            onPanelChange={setCustomizePanelPx}
            onUeMessage={subscribeUE}
            bgMode={environment.bgmode}
            onBgMode={(m) => setEnvironment({ bgmode: m })}
            instanceName={currentInstance?.name ?? ''}
            onRenameInstance={currentInstance && IDENTITY_HOSTS.has(currentInstance.agentId)
              ? (name) => renameInstance(currentInstance.id, name)
              : undefined}
          />
        )}
      </AnimatePresence>

      {/* Add-a-character picker, shown over the blank stage when the switcher
          cycles onto the Add slot (UE cleared to an empty scene). */}
      <AnimatePresence>
        {addPickerOpen && isConnected && (
          <AddCharacterPicker
            key="add-picker"
            entries={storeEntries}
            bundle={storeBundle}
            roster={agentStack}
            agentById={agentById}
            baseInstanceId={BASE_INSTANCE_ID}
            onPick={handlePickAgent}
            onBuy={(sku) => { void handleBuy(sku); }}
            onDownload={(id) => { void handleDownloadPak(id); }}
            onRename={renameInstance}
            onRemove={handleRemoveInstance}
            onCancel={handleCancelAdd}
            onAddCustom={() => setAddCustomOpen(true)}
            onOpenCommunity={authToken ? () => setCommunityOpen(true) : undefined}
            allowCustom={CUSTOM_CHARACTERS_ENABLED}
            customInstances={agentStack
              .filter((i) => IDENTITY_HOSTS.has(i.agentId))
              .map((i) => ({ instanceId: i.id, name: i.name?.trim() || 'Custom' }))}
            onPickInstance={(instanceId) => selectInstance(instanceId, 1)}
          />
        )}
      </AnimatePresence>

      {/* Photo-capture flow for a custom agent, layered over the picker.
          Gated: with CUSTOM_CHARACTERS_ENABLED off nothing can open it, and
          the mount is guarded too so no future entry point can either. */}
      <AnimatePresence>
        {CUSTOM_CHARACTERS_ENABLED && addCustomOpen && (
          <AddCustomOverlay
            key={`add-custom-${unrealHandoff?.n ?? 0}`}
            authToken={authToken ?? null}
            importPath={unrealHandoff?.path ?? null}
            onClose={() => { setAddCustomOpen(false); setUnrealHandoff(null); }}
            onIdentityReady={({ dnaPath, blobPath, baseColorPath, jointsPath, normalPath, groomsDir, bodyAxes, grooming, unrealName }) => {
              // The local pipeline produced the identity artifacts: create the
              // custom instance on the generic host and switch to it. The
              // characterReady handler sends applyIdentity once UE reports the
              // spawn complete (and again on every future reconcile), then
              // lands the user in the customization UI to name + style it.
              const id = addInstance(UNIFIED_AGENT.agentId);
              setInstanceIdentity(id, {
                dnaPath, blobPath, baseColorPath, jointsPath, normalPath, groomsDir, bodyAxes,
                gender: grooming?.gender, build: grooming?.build,
              });
              // Vision-picked grooming becomes the instance's starting
              // wardrobe, so the character spawns with hair/brows/lashes
              // matched to the photo instead of the generic's defaults.
              const wardrobe: WardrobeSettings | null = grooming
                ? {
                    hairIndex: grooming.hairIndex,
                    browIndex: grooming.browIndex,
                    lashIndex: grooming.lashIndex,
                    // Colours come from the same photo read. The main process
                    // resolved the names it picked into material values, so a
                    // custom character arrives coloured rather than defaulting
                    // to the base character's hair and eyes.
                    ...(grooming.hairColorParams
                      ? { hairColor: { preset: hairPresetFor(grooming.hairColorParams), ...grooming.hairColorParams } }
                      : {}),
                    ...(grooming.irisVariant ? { eyeColor: { iris: grooming.irisVariant } } : {}),
                  }
                : null;
              if (wardrobe) setInstanceWardrobe(id, wardrobe);
              setSelectedInstanceId(id);
              setAddCustomOpen(false);
              setUnrealHandoff(null);
              setAddPickerOpen(false);
              if (unrealName) {
                // An Unreal export arrives dressed and groomed: ask who it is
                // instead of opening the wardrobe.
                const name = displayNameFromExport(unrealName);
                renameInstance(id, name);
                setSetupFor({ instanceId: id, name });
              } else {
                customizeOnReadyRef.current = UNIFIED_AGENT.agentId;
              }
              switchUeToAgent(UNIFIED_AGENT.agentId, 1, wardrobe);
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {setupFor && (
          <CharacterSetupPanel
            key={`setup-${setupFor.instanceId}`}
            initialName={setupFor.name}
            defaultVibe={{
              formality: profile?.vibe_formality ?? DEFAULT_VIBE.vibe_formality,
              humor: profile?.vibe_humor ?? DEFAULT_VIBE.vibe_humor,
              directness: profile?.vibe_directness ?? DEFAULT_VIBE.vibe_directness,
              verbosity: profile?.vibe_verbosity ?? DEFAULT_VIBE.vibe_verbosity,
            }}
            ttsProvider={setupTts}
            onPreview={async (voices, line) => {
              try {
                const result = await speakViaSoul(line, { voices, mood: 'joyful' });
                dispatchChatResultRef.current(result);
                await new Promise((r) => window.setTimeout(r, Math.min(8000, Number((result as { duration?: unknown }).duration ?? 2) * 1000)));
              } catch (err) {
                console.warn('[setup] voice preview failed', err);
              }
            }}
            onFinish={(r) => {
              setInstancePersona(setupFor.instanceId, r);
              // Once they are dressed too, offer (once) to share them.
              setStageTask({ instanceId: setupFor.instanceId, kind: 'share' });
              setSetupFor(null);
              // Named, given a vibe and a voice: the last thing anyone wants to
              // do with a new character is look at them. Hand straight over to
              // Customize rather than dropping the user back on the chat
              // screen to go and find the wardrobe themselves.
              openCustomizationRef.current?.();
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {communityOpen && authToken && (
          <CommunityOverlay
            key="community"
            token={authToken}
            onClose={() => { setCommunityOpen(false); setCommunityNotice(null); setCommunityTab('browse'); }}
            initialTab={communityTab}
            notice={communityNotice}
            onInstall={installCommunityCharacter}
            shareables={agentStack
              .filter((i) => canShare(i) && !i.sharedListingId)
              .map((i) => ({ id: i.id, name: i.name?.trim() || 'Custom' }))}
            onShare={(instanceId) => {
              setCommunityOpen(false);
              setStageTask({ instanceId, kind: 'share' });
              selectInstance(instanceId, 1);
            }}
            retakeable={agentStack.filter((i) => i.sharedListingId).map((i) => i.sharedListingId as string)}
            onRetake={(listingId) => {
              const owner = agentStack.find((i) => i.sharedListingId === listingId);
              if (!owner) return;
              setCommunityOpen(false);
              setCommunityNotice(null);
              setStageTask({ instanceId: owner.id, kind: 'retake', listingId });
              selectInstance(owner.id, 1);
            }}
            onDeleted={(listingId) => {
              const owner = agentStack.find((i) => i.sharedListingId === listingId);
              if (owner) setInstanceCommunity(owner.id, { sharedListingId: null });
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {shareFor && authToken && (() => {
          const inst = agentStack.find((i) => i.id === shareFor.instanceId);
          return inst ? (
            <ShareSheet
              key={`share-${shareFor.instanceId}`}
              token={authToken}
              inst={inst}
              thumb={shareFor.thumb}
              voiceName={shareFor.voiceName}
              onClose={() => setShareFor(null)}
              onShared={(listingId) => setInstanceCommunity(shareFor.instanceId, { sharedListingId: listingId })}
            />
          ) : null;
        })()}
      </AnimatePresence>

      {/* Settings modal, separate from CustomizationOverlay so the two
          can't collide if the user opens settings during a wardrobe
          session. AnimatePresence is INSIDE SettingsPanel since the
          panel needs to animate its own backdrop fade. */}
      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={() => void refreshActiveLlmModel()}
        voiceAgents={agentStack.map((i) => ({
          id: i.id,
          label: characterFor(i.agentId, i.name).displayName,
          voice: i.voice,
        }))}
        onAssignVoice={setInstanceVoice}
      />

      {/* Greeting + ambient widgets. Gated only on a connected stream
          (NOT on a session) so the time + welcome + cycling quote greet
          the user even before they sign in / finish onboarding. The
          ambient widgets nested inside stay gated on `onboardingComplete`
          since they need the profile (timezone / city / interests).
          When customization mode is on, hide all of it so the character
          stands alone in the fitting room. */}
      {isConnected && !customizationActive && !addPickerOpen && (
        <>
      <Greeting
        userName={
          // Wizard open → prefer the live-typing name so the Greeting
          // tracks the input. Once the field is non-empty it wins
          // over the saved profile (the user is actively editing).
          // Wizard closed → fall back to the saved profile, then to
          // the generic "friend" placeholder.
          (wizardMode && wizardLiveName.trim())
            ? wizardLiveName.trim()
            : (profile?.name || 'friend')
        }
        onHeight={setGreetingHeight}
      />
      {/* The ambient column stands down for a focused moment, the same way it
          does for the onboarding wizard. The greeting above stays: it is part
          of the room, not a widget competing with the sheet. */}
      {!setupActive && (
      <GlanceColumn
        side="right"
        // Level with the greeting's headline (clear of the account pill above); the column runs down to just above
        // the input bar and scrolls past that.
        top={GREETING_TOP + 80}
        reminders={onboardingComplete ? reminders : null}
        onCompleteReminder={(id) => {
          // Optimistic: the row already ticked itself; drop it from the
          // list a beat later and let the count change refetch the truth.
          void completeReminder(id).then((done) => {
            if (!done) {
              // Soul refused or was unreachable: refetch so the row comes
              // back instead of vanishing on a lie.
              showVoiceNoticeRef.current?.('Could not complete that reminder right now.', 'generic');
              setRemindersCount((c) => c + 1);
              return;
            }
            window.setTimeout(() => {
              setReminders((prev) => prev.filter((r) => r.id !== id));
              setRemindersCount((c) => Math.max(0, c - 1));
            }, 420);
          });
        }}
        activeWidget={activeWidget}
        onOpen={handleToggleWidget}
        onClose={handleCloseSheet}
        onRemindersChanged={() => setRemindersCount((c) => c + 1)}
        refreshKey={refreshKey}
        glance={profile?.glance ?? null}
        onGlanceChange={handleGlanceChange}
        onSummarizeArticle={handleSummarizeArticle}
        onAddReminder={(day) => {
          // Reminders + (and "Add a reminder" / "Add on <day>"): a fill-in
          // sentence in the input bar instead of a form (services/
          // reminderTemplate). Pressing + means typing, and voice mode keeps
          // the box read-only for its transcript, so it steps aside first.
          if (voice.isListening) void voice.stop();
          inputBarRef.current?.insertTemplate(buildReminderTemplate({ day }));
        }}
        customWidgets={customWidgets}
        onCustomWidgetsChanged={() => { void refreshCustomWidgets(); }}
      />
      )}

      {/* Ambient widget sheets are disabled until onboarding completes — they
          need the user's profile (timezone/city/interests) and shouldn't
          clutter first-run setup. The widget row itself lives above the
          input bar (dock layer below). */}
      {onboardingComplete && (
        <>
        </>
      )}

      {/* Status pills, attached screenshots, and the InputBar all moved
          out of this conditional, they now live in the App-level "dock
          layer" container below, which spans the stage whether or not
          the chat pane is open. */}

        </>
      )}
      </div>{/* /stage */}

      {/* Onboarding wizard. Lives OUTSIDE the hasSession-gated workspace
          fragment so it can mount pre-auth: first run boots straight into
          the stream + this wizard (Welcome -> Get started -> the login/
          signup step lives inside the wizard itself via AuthPanel). Also
          opened on demand via the pencil icon / /onboard slash command.
          The welcome line plays on first-run mount; the aha-moment
          greeting plays after a successful save. Both flow through
          dispatchChatResult so UE plays them via the same reply path. */}
      <AnimatePresence>
        {isConnected && !customizationActive && !addPickerOpen && !setupActive && wizardMode && (
          <Wizard
            key="onboarding-wizard"
            firstRun={wizardMode === 'first'}
            characterReady={ueActiveAgentId === BASE_AGENT}
            initial={profile}
            hasSession={hasSession}
            authUser={authUser}
            onSignedIn={handleSignedIn}
            personaPrompt={persona.prompt}
            onSave={async (p) => {
              const doc = { ...profileRef.current, ...p, roster: stackRef.current, environment: envRef.current };
              await requestSettingsPush(doc, authToken ?? null, authUser?.id ?? null);
              return doc;
            }}
            onChatResult={dispatchChatResult}
            onComplete={(saved) => {
              setProfile(saved);
              setWizardMode(null);
              // The wizard may have updated the chat model (and thus
              // vision capability), re-read apiKeys so the input bar
              // gates its image-attach button against the new pick.
              void refreshActiveLlmModel();
            }}
            onCancel={() => {
              setWizardMode(null);
              void refreshActiveLlmModel();
            }}
            onIdentityNameChange={setWizardLiveName}
          />
        )}
      </AnimatePresence>

      {/* Dock layer, single container for the InputBar, the escalation
          status pills, and the attached-screenshot strip. It spans the
          stage, and it stays there when the chat pane opens: the pane
          brings its own space with it, so the bar, the widget rail and
          the camera toggle keep the places the user knows them by. (It
          used to slide over into the pane region, which is what put the
          widgets behind the history.) Z-index 38 sits above the chat pane
          (35) and below the titlebar (50). */}
      {isConnected && hasSession && !customizationActive && !addPickerOpen && !setupActive && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            zIndex: 38,
            pointerEvents: 'none',
            ...stageBox,
          }}
        >
          {/* Pending screenshot stack, chips above the bar, animate
              in from below, hover reveals × per chip, full row rides
              along on send. */}
          {(attachedImages.length > 0 || attachedArticle) && (
            <div
              style={{
                position: 'absolute',
                left: 32,
                right: 32,
                bottom: 122,
                zIndex: 32,
                pointerEvents: 'auto',
                display: 'flex',
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: 8,
                alignItems: 'flex-end',
              }}
            >
              <AnimatePresence initial={false}>
                {attachedArticle && (
                  <motion.div
                    key={`article-${attachedArticle.key}`}
                    layout
                    initial={{ opacity: 0, y: 10, scale: 0.94 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.94 }}
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <ArticleChip
                      article={attachedArticle.article}
                      state={attachedArticle.read === undefined ? 'reading' : attachedArticle.read?.text ? 'ready' : 'headline'}
                      onDismiss={() => { setAttachedArticle(null); articleReadRef.current = null; }}
                    />
                  </motion.div>
                )}
                {attachedImages.map((img) => (
                  <motion.div
                    key={img.id}
                    layout
                    initial={{ opacity: 0, y: 10, scale: 0.94 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.94 }}
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <ScreenshotThumbnail
                      base64={img.base64}
                      onDismiss={() =>
                        setAttachedImages((prev) =>
                          prev.filter((x) => x.id !== img.id))
                      }
                    />
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}

          {/* InputBar, single-mount, slides with the parent dock
              layer between workspace bottom and chat-pane bottom.
              Hidden during the wizard since the wizard occupies this
              same anchor. Gated on profile so it doesn't flash before
              the first profile fetch resolves. */}
          {/* Her current reply, written out on the right as she says it; only while the chat pane is closed
              (the pane holds the whole conversation). Sits just above the input bar. */}
          {profile !== undefined && !wizardMode && !setupActive && (
            <SpokenTranscript
              turns={memory.turns}
              show={!chatPaneOpen && isConnected && !customizationActive}
              top={GREETING_TOP + greetingHeight + 28}
              // Above the input bar, and above staged screenshots, which share this bottom-left corner.
              bottom={Math.max(16 + barHeight + 18, attachedImages.length > 0 ? 220 : 0)}
              // Escalation activity ("thinking", tool calls) as the newest line of the conversation.
              status={escalating ? statusHistory : []}
              left={30}
            />
          )}
          {profile !== undefined && !wizardMode && !setupActive && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              style={{
                position: 'absolute',
                left: 16,
                right: 16,
                bottom: 16,
                zIndex: 30,
                pointerEvents: 'none',
              }}
            >
              <div ref={barBoxRef} style={{ pointerEvents: 'auto' }}>
                <InputBar
                  ref={inputBarRef}
                  personaName={characterName}
                  isSending={isSending}
                  passthrough={passthrough}
                  onExitPassthrough={() => setPassthrough(false)}
                  passthroughAgent={passthroughAgent
                    ? (passthroughAgent.project
                        ? `${passthroughAgent.name} · ${passthroughAgent.project}`
                        : passthroughAgent.name)
                    : null}
                  passthroughVerbosity={passthroughPrefs.verbosity}
                  passthroughMuted={passthroughPrefs.muted}
                  onSetPassthroughVerbosity={setPassthroughVerbosity}
                  onTogglePassthroughMuted={togglePassthroughMuted}
                  disabled={!isConnected}
                  hasAttachments={attachedImages.length > 0 || !!attachedArticle}
                  placeholderOverride={attachedArticle ? 'Ask about this article, or just send' : undefined}
                  attachHint={canAttachImages ? null : visionHint}
                  chatModel={activeLlmModel}
                  onChatModelChanged={() => void refreshActiveLlmModel()}
                  onSendMessage={handleSendMessage}
                  onOpenSheet={handleToggleWidget}
                  onDispatchAnimation={dispatchAnimation}
                  onClearMemory={handleClearMemory}
                  onOpenOnboarding={() => setWizardMode('edit')}
                  onExpress={handleExpress}
                  videoCall={{
                    active: videoCall && camera.active,
                    available: videoCallAvailable,
                    hint: videoCallAvailable ? null : visionHint,
                    toggle: () => { void handleVideoCallToggle(); },
                  }}
                  voice={{
                    active: voice.isListening || liveActive,
                    // Only block STARTING voice while she's replying. It must
                    // always be possible to STOP it: in continuous mode every
                    // turn sets isSending, which used to grey the button out
                    // (0.4 opacity, not-allowed) and pulse it while the mic was
                    // still hot, so you couldn't switch voice mode off until she
                    // finished. That was the erratic behaviour.
                    disabled: isSending && !voice.isListening && !liveActive,
                    getVadLevel: voice.getVadLevel,
                    isUserSpeaking: voice.isUserSpeaking,
                    isTranscribing: voice.isTranscribing,
                    toggle: () => { void handleVoiceToggle(); },
                    start: () => { void voice.start(); },
                    stop: () => { void voice.stop(); },
                    // Mute applies to continuous voice mode (the speech-to-speech mode owns its own mic).
                    muted: voice.muted,
                    toggleMute: voice.isListening && !liveActive ? () => voice.setMuted(!voice.muted) : undefined,
                  }}
                  // Voice-active visual state during BOTH PTT and continuous
                  // mode. PTT flips streaming.isActive on start(); continuous
                  // mode flips it when VoiceController calls startFeed() at
                  // speech onset. OR'ing `voice.isListening` covers the brief
                  // gap between mic toggle and the WS handshake.
                  //
                  // The bar shows ONLY committed transcript while you speak.
                  // The committed text already lands in the textarea via the
                  // setText effect above; we used to ALSO pass `display`
                  // (committed + tentative) as a gray overlay, which re-rendered
                  // every committed word a second time. Unconfirmed words are no
                  // longer drawn at all.
                  voiceActive={!passthrough && (streaming.isActive || voice.isListening || liveActive)}
                  // The unstable transcriber tail, shown as a dim ghost after
                  // the committed text (which rides `message` via setText). The
                  // InputBar mirror renders committed once + this once, so no
                  // double-draw. Cleared to '' when not streaming so it never
                  // lingers after finalize.
                  tentative={streaming.isActive ? streaming.tentative : ''}
                  agents={personaAgents}
                  selectedAgentId={selectedInstanceId}
                  onSelectAgent={(id) => selectInstance(id, 1)}
                  onAddAgent={() => selectInstance(ADD_SLOT, 1)}
                  personaDisabled={!isConnected}
                  onPasteImage={handlePasteImage}
                  onAttachImages={handleAttachImages}
                  canAttachImages={canAttachImages}
                  chatPaneOpen={chatPaneOpen}
                  leadingControls={isConnected && !customizationActive ? (
                    <>
                      {/* Character controls, in the bar since 2026-12-02 (they used to float over her
                          shoulder): wardrobe, then camera framing. */}
                      {onboardingComplete && (
                        <BarIconButton
                          ref={triggerRefs.wardrobe}
                          label="Customization"
                          active={activeWidget === 'wardrobe'}
                          onClick={() => handleToggleWidget('wardrobe')}
                          sheetTrigger
                        >
                          <Shirt size={18} strokeWidth={2} />
                        </BarIconButton>
                      )}
                      <CameraModeToggle mode={cameraMode} onChange={setCameraMode} variant="bar" />
                    </>
                  ) : null}
                />
              </div>

              {/* Pipeline error: the chat / voice request failed (bad key, no
                  model picked, provider down). Anchored to the input-bar
                  wrapper so it sits right above the bar and left-aligned with
                  it, at any bar height. End users can't see devtools, so this
                  is the only place they learn the turn failed. On-brand error
                  vocabulary: soft-cinder tint + full border + icon. */}
              <AnimatePresence>
                {pipelineError && (
                  <motion.div
                    key="pipeline-error"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    role="alert"
                    onClick={() => setPipelineError(null)}
                    style={{
                      position: 'absolute',
                      bottom: 'calc(100% + 10px)',
                      left: 0,
                      zIndex: 60,
                      maxWidth: 460,
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 9,
                      padding: '11px 14px',
                      borderRadius: 12,
                      background: 'rgba(200, 122, 122, 0.14)',
                      border: '1px solid rgba(200, 122, 122, 0.40)',
                      backdropFilter: 'var(--glass-blur)',
                      WebkitBackdropFilter: 'var(--glass-blur)',
                      boxShadow: '0 12px 30px -12px rgba(0,0,0,0.62)',
                      color: 'var(--text-primary)',
                      fontSize: 12.5,
                      lineHeight: 1.45,
                      cursor: 'pointer',
                      pointerEvents: 'auto',
                    }}
                  >
                    <AlertTriangle
                      size={15}
                      strokeWidth={2.2}
                      style={{ flexShrink: 0, marginTop: 1, color: 'var(--danger, #c87a7a)' }}
                    />
                    <span>{pipelineError}</span>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </div>
      )}

      {/* Titlebar, full window width, OUTSIDE the workspace wrapper so
          the window chrome stays edge-to-edge even with the chat pane
          open. Z-index 50 keeps it above both workspace and pane.
          In customization mode we drop into "minimal", the profile
          cluster + wordmark hide, but pin / minimize / close stay so
          the window remains manageable. */}
      <Titlebar
        minimalMode={customizationActive}
        // Keep the profile capsule over the character. Without this it
        // rides the window's right edge, which is the chat pane once that
        // is open, and lands on top of the pane's own header.
        rightInset={paneInset}
        // Customization mode no longer borrows the Titlebar's leftSlot
        // for its back button. The back button + "Customization" label
        // now live as a single cluster inside CustomizationOverlay,
        // positioned below the macOS traffic lights so both belong to
        // the same left-side beat. Titlebar in minimalMode just hides
        // its profile cluster and shows the platform window controls.
        showReconnecting={showReconnecting}
        user={authUser}
        onSignOut={() => { void handleSignOut(); }}
        onResetAccount={() => { void handleResetAccount(); }}
        onResetSession={handleResetSession}
        onOpenSettings={() => setSettingsOpen(true)}
        clawsBalance={hasSession ? clawsBalance : undefined}
      />

      {/* New-account notice: this machine's previous API keys were cleared
          (keys are local secrets, never synced to an account). Nudge the user
          to re-enter them in Settings. Dismissible. */}
      {/* Voice / mic warning — same top-banner treatment as the "re-enter your
          keys" notice. Mic denials are accent-tinted and sticky with an Open
          Settings action; generic voice hiccups are neutral and self-clear. */}
      {voiceNotice && (
        <div
          role="alert"
          style={{
            position: 'absolute',
            top: 46,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 59,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            maxWidth: 440,
            padding: '9px 12px 9px 14px',
            borderRadius: 12,
            background: 'var(--glass-bg-panel, rgba(40, 48, 65, 0.66))',
            border: `1px solid ${voiceNotice.kind !== 'generic' ? 'color-mix(in srgb, var(--accent) 45%, transparent)' : 'rgba(255,255,255,0.12)'}`,
            backdropFilter: 'var(--glass-blur)',
            WebkitBackdropFilter: 'var(--glass-blur)',
            boxShadow: '0 10px 28px -12px rgba(0,0,0,0.6)',
            color: 'var(--text-primary)',
            fontSize: 12.5,
            lineHeight: 1.35,
          }}
        >
          <span style={{ flex: 1 }}>{voiceNotice.text}</span>
          {(voiceNotice.kind === 'mic' || voiceNotice.kind === 'camera') && (
            <button
              type="button"
              onClick={() => {
                if (voiceNotice.kind === 'camera') void window.electronAPI?.camera?.openSettings?.();
                else void window.electronAPI?.mic?.openSettings?.();
              }}
              style={{
                flex: '0 0 auto',
                padding: '5px 10px',
                borderRadius: 8,
                border: '1px solid color-mix(in srgb, var(--accent) 55%, transparent)',
                background: 'color-mix(in srgb, var(--accent) 20%, transparent)',
                color: 'var(--text-primary)',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Open Settings
            </button>
          )}
          <button
            type="button"
            onClick={() => setVoiceNotice(null)}
            aria-label="Dismiss"
            style={{
              flex: '0 0 auto',
              width: 22,
              height: 22,
              padding: 0,
              borderRadius: '50%',
              border: 'none',
              background: 'transparent',
              color: 'var(--text-ghost)',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <X size={14} strokeWidth={2.4} />
          </button>
        </div>
      )}

      {apiKeysNotice && hasSession && (
        <div
          style={{
            position: 'absolute',
            top: 46,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 58,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            maxWidth: 440,
            padding: '9px 12px 9px 14px',
            borderRadius: 12,
            background: 'var(--glass-bg-panel, rgba(40, 48, 65, 0.66))',
            border: '1px solid rgba(255,255,255,0.12)',
            backdropFilter: 'var(--glass-blur)',
            WebkitBackdropFilter: 'var(--glass-blur)',
            boxShadow: '0 10px 28px -12px rgba(0,0,0,0.6)',
            color: 'var(--text-primary)',
            fontSize: 12.5,
            lineHeight: 1.35,
          }}
        >
          <span style={{ flex: 1 }}>
            Signed in to a different account on this device. Your saved API keys were
            cleared, re-enter them in Settings.
          </span>
          <button
            type="button"
            onClick={() => { setApiKeysNotice(false); setSettingsOpen(true); }}
            style={{
              flex: '0 0 auto',
              padding: '5px 10px',
              borderRadius: 8,
              border: '1px solid rgba(255,255,255,0.16)',
              background: 'rgba(255,255,255,0.08)',
              color: 'var(--text-primary)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Settings
          </button>
          <button
            type="button"
            onClick={() => setApiKeysNotice(false)}
            aria-label="Dismiss"
            style={{
              flex: '0 0 auto',
              width: 22,
              height: 22,
              padding: 0,
              borderRadius: '50%',
              border: 'none',
              background: 'transparent',
              color: 'var(--text-ghost)',
              cursor: 'pointer',
            }}
          >
            <X size={13} strokeWidth={2} />
          </button>
        </div>
      )}

      {/* Store toast. 'added' fires when a purchase lands (entitlement appears
          via the checkout deep link or the post-checkout poll) — the download
          then auto-starts. 'ready' fires when the bought character finishes
          downloading + mounting. Warm accent edge + check mark, auto-dismisses. */}
      <AnimatePresence>
        {storeToast && hasSession && (
          <motion.div
            key="store-toast"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            style={{
              position: 'absolute',
              top: 46,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 59,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              maxWidth: 460,
              padding: '11px 14px',
              borderRadius: 12,
              // Same tinted-surface treatment as the pipeline-error toast
              // (full border + matching tint), just keyed to the ember
              // accent since this is a positive confirmation. No side-stripe.
              background: 'rgba(196, 68, 68, 0.13)',
              border: '1px solid rgba(196, 68, 68, 0.38)',
              backdropFilter: 'var(--glass-blur)',
              WebkitBackdropFilter: 'var(--glass-blur)',
              boxShadow: '0 12px 30px -12px rgba(0,0,0,0.62)',
              color: 'var(--text-primary)',
              fontSize: 12.5,
              lineHeight: 1.35,
            }}
          >
            <Check
              size={15}
              strokeWidth={2.4}
              aria-hidden
              style={{ flexShrink: 0, marginTop: 1, color: 'var(--accent, #c44444)' }}
            />
            <span style={{ flex: 1 }}>
              {(() => {
                const names = storeToast.ids.map((id) => agentById[id]?.name ?? id);
                if (storeToast.kind === 'ready') {
                  return <><b>{names[0]}</b> is ready, pick it from the + menu to start chatting.</>;
                }
                if (names.length === 1) {
                  return <><b>{names[0]}</b> was added to your account, downloading now…</>;
                }
                return <><b>{names.length} characters</b> were added to your account, downloading now…</>;
              })()}
            </span>
            <button
              type="button"
              onClick={() => setStoreToast(null)}
              aria-label="Dismiss"
              style={{
                flex: '0 0 auto',
                width: 22,
                height: 22,
                padding: 0,
                borderRadius: '50%',
                border: 'none',
                background: 'transparent',
                color: 'var(--text-ghost)',
                cursor: 'pointer',
              }}
            >
              <X size={13} strokeWidth={2} />
            </button>
          </motion.div>
        )}

        {/* Non-blocking provisioning status. Shown while owned characters are
            still being fetched at startup so it reads as a deliberate init
            step. The base character streams behind it; the + menu blocks
            switching to anything not yet ready, so nothing breaks. Auto-hides
            the instant every owned pak is on disk (the common warm relaunch
            case never sees it). Sits just under the store toast slot. */}
        {provisioningIds.length > 0 && hasSession && (
          <motion.div
            key="provisioning-status"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            style={{
              position: 'absolute',
              top: 46,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 58,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              maxWidth: 460,
              padding: '11px 14px',
              borderRadius: 12,
              background: 'var(--glass-bg-panel, rgba(40, 48, 65, 0.72))',
              border: '1px solid var(--glass-border, rgba(255,255,255,0.10))',
              backdropFilter: 'var(--glass-blur)',
              WebkitBackdropFilter: 'var(--glass-blur)',
              boxShadow: '0 12px 30px -12px rgba(0,0,0,0.62)',
              color: 'var(--text-primary)',
              fontSize: 12.5,
              lineHeight: 1.35,
            }}
          >
            <motion.div
              aria-hidden
              animate={{ rotate: 360 }}
              transition={{ duration: 0.9, repeat: Infinity, ease: 'linear' }}
              style={{
                flexShrink: 0,
                width: 13,
                height: 13,
                borderRadius: '50%',
                border: '2px solid var(--text-ghost, rgba(255,255,255,0.28))',
                borderTopColor: 'var(--accent, #c44444)',
              }}
            />
            <span style={{ flex: 1 }}>
              {(() => {
                const names = provisioningIds.map((id) => agentById[id]?.name ?? id);
                const lead = names.length === 1
                  ? <><b>{names[0]}</b> is</>
                  : <><b>{names.length} characters</b> are</>;
                return <>Getting {lead} ready…</>;
              })()}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* "Not enough claws" notice — shown when a character spend can't be
          covered by the current balance. Auto-dismisses. */}
      <AnimatePresence>
        {clawsNotice && hasSession && (
          <motion.div
            key="claws-notice"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            style={{
              position: 'absolute',
              top: 46,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 59,
              maxWidth: 440,
              display: 'flex',
              alignItems: 'flex-start',
              gap: 9,
              padding: '11px 14px',
              borderRadius: 12,
              // Same cinder treatment as the pipeline-error toast: this is a
              // soft-failure ("can't cover the spend"), full border + tint,
              // no side-stripe.
              background: 'rgba(200, 122, 122, 0.14)',
              border: '1px solid rgba(200, 122, 122, 0.40)',
              backdropFilter: 'var(--glass-blur)',
              WebkitBackdropFilter: 'var(--glass-blur)',
              boxShadow: '0 12px 30px -12px rgba(0,0,0,0.62)',
              color: 'var(--text-primary)',
              fontSize: 12.5,
              lineHeight: 1.4,
            }}
          >
            <AlertTriangle
              size={15}
              strokeWidth={2.2}
              style={{ flexShrink: 0, marginTop: 1, color: 'var(--danger, #c87a7a)' }}
            />
            <span>{clawsNotice}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* The handle that opens and closes the history, halfway down the
          right edge of the stage: the window's edge while it is closed, the
          divider once it is open. Its own layer so it clears the stage
          content without joining the dock's bottom-anchored stack. */}
      {isConnected && hasSession && !customizationActive && !addPickerOpen && !setupActive && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            zIndex: 39,
            pointerEvents: 'none',
            ...stageBox,
          }}
        >
          <ChatPaneEdgeTab
            open={chatPaneOpen}
            onToggle={() => setChatPaneOpen((o) => !o)}
          />
        </div>
      )}

      {/* Chat history side pane. It does not slide and the stage does not
          shrink: the window grows by the pane's width, so the pane simply
          occupies the room the window made for it. Only mounted once
          a session exists (authed or guest); conversation history
          comes from the per-persona localStorage memory. Hidden
          while customization mode is active. */}
      {isConnected && hasSession && !customizationActive && !addPickerOpen && !setupActive && (
        <ChatPane
          open={chatPaneOpen}
          turns={memory.turns}
          personaName={characterName}
          width={chatPaneWidth}
          toolEvents={toolEvents}
          escalating={escalating}
          onResizeStart={handlePaneResizeStart}
          barHeight={barHeight}
          chats={sessions.chats}
          currentChatId={sessions.currentId}
          onNewChat={sessions.newChat}
          onSwitchChat={sessions.switchTo}
          onRenameChat={sessions.rename}
          onDeleteChat={sessions.remove}
          onResetChat={() => memory.clear()}
        />
      )}

    </div>
  );
}

// ---------------------------------------------------------------------
// Screenshot thumbnail, pending attachment preview shown above the
// input bar after the user captures a region via Ctrl+Shift+G. Hover
// reveals a circular × that clears the attachment without sending.
// ---------------------------------------------------------------------

function ScreenshotThumbnail({
  base64,
  onDismiss,
}: {
  base64: string;
  onDismiss: () => void;
}) {
  const [hover, setHover] = useState(false);
  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        position: 'relative',
        height: 84,
        maxWidth: 220,
        borderRadius: 10,
        overflow: 'hidden',
        border: '1px solid rgba(255, 255, 255, 0.18)',
        boxShadow: '0 6px 20px -4px rgba(0, 0, 0, 0.50)',
        background: 'rgba(20, 22, 28, 0.6)',
        backdropFilter: 'blur(20px) saturate(1.2)',
        WebkitBackdropFilter: 'blur(20px) saturate(1.2)',
        cursor: 'default',
      }}
    >
      <img
        src={`data:image/png;base64,${base64}`}
        // Empty alt: the thumbnail is decorative UI, not standalone
        // content. Screen readers skip it; on render failure no text
        // leaks where the image would be.
        alt=""
        draggable={false}
        style={{
          display: 'block',
          height: '100%',
          width: 'auto',
          maxWidth: 220,
          objectFit: 'cover',
        }}
      />
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Remove screenshot"
        style={{
          position: 'absolute',
          top: 6,
          right: 6,
          width: 20,
          height: 20,
          borderRadius: '50%',
          background: 'rgba(20, 20, 20, 0.85)',
          border: '1px solid rgba(255, 255, 255, 0.22)',
          color: 'rgba(255, 255, 255, 0.95)',
          // Flex-center the icon so it lands dead center regardless
          // of font metrics. Replaces a literal '×' glyph (which sat
          // a few pixels above the optical center on most fonts).
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 0,
          cursor: 'pointer',
          opacity: hover ? 1 : 0,
          transform: hover ? 'scale(1)' : 'scale(0.85)',
          transition:
            'opacity 0.16s cubic-bezier(0.16,1,0.3,1), transform 0.16s cubic-bezier(0.16,1,0.3,1)',
        }}
        onMouseDown={(e) => e.preventDefault()}
      >
        <X size={12} strokeWidth={2.4} />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------
// Staged news article chip: source, read state and headline above the
// input bar, in the same frosted material as the bar. The x unstages it.
// ---------------------------------------------------------------------

function ArticleChip({
  article,
  state,
  onDismiss,
}: {
  article: NewsArticle;
  state: 'reading' | 'ready' | 'headline';
  onDismiss: () => void;
}) {
  return (
    <div
      style={{
        position: 'relative',
        width: 300,
        maxWidth: '100%',
        padding: '9px 36px 10px 12px',
        borderRadius: 12,
        border: '1px solid rgba(255, 255, 255, 0.14)',
        boxShadow: '0 6px 20px -4px rgba(0, 0, 0, 0.45)',
        background: 'rgba(40, 48, 65, 0.62)',
        backdropFilter: 'blur(32px) saturate(1.6)',
        WebkitBackdropFilter: 'blur(32px) saturate(1.6)',
        display: 'flex',
        flexDirection: 'column',
        gap: 3,
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, fontSize: 10.5, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-secondary)' }}>
        <Newspaper size={12} strokeWidth={2.2} aria-hidden style={{ flexShrink: 0 }} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{article.source}</span>
        {state !== 'ready' && (
          <span style={{ flexShrink: 0, color: 'var(--text-ghost)' }}>
            {state === 'reading' ? 'Reading…' : 'Headline only'}
          </span>
        )}
      </span>
      <span style={{ fontSize: 13, fontWeight: 500, lineHeight: 1.3, color: 'var(--text-primary)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
        {article.title}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Remove article"
        title="Remove"
        onMouseDown={(e) => e.preventDefault()}
        style={{
          position: 'absolute', top: 8, right: 8,
          width: 20, height: 20, borderRadius: '50%',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          padding: 0, background: 'rgba(255, 255, 255, 0.08)',
          border: '1px solid rgba(255, 255, 255, 0.14)',
          color: 'var(--text-secondary)', cursor: 'pointer',
          transition: 'background 0.15s var(--ease-out-quart), color 0.15s var(--ease-out-quart)',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255, 255, 255, 0.16)'; e.currentTarget.style.color = 'var(--text-primary)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)'; e.currentTarget.style.color = 'var(--text-secondary)'; }}
      >
        <X size={11} strokeWidth={2.4} />
      </button>
    </div>
  );
}
