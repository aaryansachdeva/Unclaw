// Side-anchored chat history pane. Toggled from the input bar's expand
// button. Distinct cool-gray surface (deliberately NOT the warm frosted
// glass the rest of the app uses) so it reads as a focused work pane
// next to the theatrical streamed companion.
//
// Aesthetic direction: refined-utilitarian. Tight type, dense rows,
// minimal chrome. The contrast against the app's frosted body is what
// makes it feel premium — control panel next to stage.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Newspaper, ChevronLeft, ChevronRight, RotateCcw, Plus, MessagesSquare, X } from 'lucide-react';
import type { Turn } from '../hooks/useChatMemory';
import { PulseGrid } from './PulseGrid';


/** The one vertical step in the pane's foot. */
const FOOT_GAP = 7;

interface ToolEvent {
  id: number;
  ts: number;
  label: string;
}

interface ChatPaneProps {
  open: boolean;
  turns: Turn[];
  personaName: string;
  /** Pixel width — driven by the parent so the pane can be a
   *  percentage of the window. Falls back to 360 if not provided. */
  width?: number;
  /** Tool events emitted by escalation, each with the timestamp it
   *  fired at. Merged with `turns` by ts and rendered as their own
   *  rows in the chat stack at the moment they happened, so the
   *  conversation reads chronologically: user turn → tool → tool →
   *  assistant turn → tool → final assistant turn, etc. */
  toolEvents?: ToolEvent[];
  /** True while an escalation is running. Drives the pulsing dot
   *  next to the LATEST tool row so the user can tell the model
   *  is still working between calls. */
  escalating?: boolean;
  /** Called when the user begins dragging the resize handle on the
   *  pane's left edge. App.tsx owns the width state. */
  onResizeStart?: (e: React.PointerEvent) => void;
  /** The input bar's measured height. The pane's foot is built to the same
   *  height so the two bottoms sit on one line across the window. */
  barHeight?: number;
  /** Every conversation this character has, newest first, for the browse
   *  list in the foot. */
  chats?: ChatListItem[];
  currentChatId?: string;
  onNewChat?: () => void;
  onSwitchChat?: (id: string) => void;
  onRenameChat?: (id: string, name: string) => void;
  onDeleteChat?: (id: string) => void;
  /** Empty the open conversation without leaving it. */
  onResetChat?: () => void;
}

export interface ChatListItem {
  id: string;
  name: string;
  updatedAt: number;
}

/** "2h", "3d", "just now". The browse list has no room for a date. */
function ago(ts: number): string {
  const s = Math.max(0, Date.now() - ts) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export function ChatPane({
  open,
  turns,
  personaName,
  width = 360,
  toolEvents,
  escalating,
  onResizeStart,
  barHeight = 96,
  chats,
  currentChatId,
  onNewChat,
  onSwitchChat,
  onRenameChat,
  onDeleteChat,
  onResetChat,
}: ChatPaneProps) {
  const [browsing, setBrowsing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const openChat = chats?.find((c) => c.id === currentChatId);
  // Closing the pane should not leave a menu open behind it for next time.
  useEffect(() => {
    if (!open) { setBrowsing(false); setRenaming(false); }
  }, [open]);
  // The bar sits 16 up from the bottom, so its top edge is that plus its own
  // height. The pane's foot is the same band, which is what puts the two
  // bottoms on one line and gives the history a floor to start above.
  const footH = barHeight + 16;
  // Header is rendered by App.tsx as a sibling (not inside this
  // component) so its z-index isn't trapped inside the chat pane's
  // stacking context — that trap is what was preventing the close
  // button from being clickable through the titlebar's drag region.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Tracks whether the user is already scrolled to the bottom. Only
  // auto-scroll on new turns when this is true — otherwise honor the
  // user's intent to read history without yanking them down.
  const pinnedToBottomRef = useRef(true);

  // No time-gap markers — pure list of turns, simplest possible read.

  // Bottom-pin behavior: detect on every scroll, auto-jump on new turn.
  // The threshold is small again now that nothing floats over the bottom
  // of the pane: the last message IS the bottom, so the user's perceived
  // bottom and the true scrollHeight are the same place.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      const dist = el.scrollHeight - (el.scrollTop + el.clientHeight);
      pinnedToBottomRef.current = dist < 16;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  // Jump to bottom when the pane opens, when new turns arrive, AND when
  // a new tool event lands. Two extra rules:
  //   1. If the newest turn is from the user, ALWAYS scroll — they just
  //      hit send and expect to see their own message regardless of
  //      whether they were technically "pinned".
  //   2. Defer the scroll one rAF tick. Framer-motion's `layout` prop
  //      on ToolEventRow + AnimatePresence can leave the scroll container
  //      with a transient scrollHeight on the same tick the new item
  //      mounts, which the browser sometimes clamps — manifesting as a
  //      jump-to-top. rAF lets layout settle before we snap.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !open) return;
    const newest = turns.length > 0 ? turns[turns.length - 1] : null;
    const userJustSent = newest && newest.role === 'user';
    if (!userJustSent && !pinnedToBottomRef.current) return;
    const r = requestAnimationFrame(() => {
      const cur = scrollRef.current;
      if (cur) cur.scrollTop = cur.scrollHeight;
    });
    return () => cancelAnimationFrame(r);
  }, [open, turns.length, toolEvents?.length]);

  // Merge turns + tool events into a single chronological timeline
  // sorted by timestamp. Each entry carries enough info for the
  // renderer to dispatch on kind. Done in useMemo so re-render is
  // cheap when neither array changed.
  type Item =
    | { kind: 'turn'; turn: Turn; ts: number }
    | { kind: 'tool'; event: ToolEvent; ts: number };
  const items = useMemo<Item[]>(() => {
    const all: Item[] = [];
    for (const t of turns) all.push({ kind: 'turn', turn: t, ts: t.ts });
    if (toolEvents) {
      for (const e of toolEvents) all.push({ kind: 'tool', event: e, ts: e.ts });
    }
    all.sort((a, b) => a.ts - b.ts);
    return all;
  }, [turns, toolEvents]);

  // The most-recent tool event gets a pulsing dot when escalation is
  // still running (signals "still working between calls").
  const latestToolId = useMemo<number | null>(() => {
    if (!toolEvents || toolEvents.length === 0) return null;
    return toolEvents[toolEvents.length - 1].id;
  }, [toolEvents]);

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          key="chat-pane"
          role="complementary"
          aria-label={`${personaName} conversation history`}
          // No slide, in either direction. The WINDOW is the animation now:
          // it grows by this pane's width to open and shrinks back to close
          // (see `window:reserve-side` in electron/main.ts), so the pane
          // simply is, or is not, in the space the window made for it.
          //
          // The old 0.32s slide out was the "glitchy close": the window had
          // already narrowed while the pane was still animating, so for a
          // third of a second a full-width pane was drawn on top of the
          // character, sweeping across her on its way out.
          initial={{ x: 0 }}
          animate={{ x: 0 }}
          exit={{ x: 0 }}
          transition={{ duration: 0 }}
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            width,
            zIndex: 35,
            // Warm navy-tinged dark, picks up the same ambient family
            // as the frosted-slate chrome (the panels use
            // `rgba(40, 48, 65, x)`). The pane stays solid (not glass)
            // because reading long copy through backdrop blur is
            // tiring, but the hue makes it feel like a continuation
            // of the workspace rather than a separate cold sidebar.
            background:
              'linear-gradient(180deg, rgba(26, 22, 24, 1) 0%, rgba(20, 17, 19, 1) 60%, rgba(15, 13, 14, 1) 100%)',
            borderLeft: '1px solid rgba(255, 255, 255, 0.06)',
            // Inner shadow on the left edge so the pane reads as
            // "carved out of the window" rather than floating.
            boxShadow: 'inset 1px 0 0 rgba(255, 255, 255, 0.04)',
            overflow: 'hidden',
            // Drag-region opt-out: the titlebar's drag region overlaps
            // the pane's top edge; without this, clicking the close
            // button or scrolling messages would also drag the window.
            WebkitAppRegion: 'no-drag',
          } as React.CSSProperties}
        >
          {/* Ambient top hairline — same detail every opened panel
              in the app carries. Pulls the chat pane into the shared
              material vocabulary even though it's tonally cooler than
              the frosted slate surfaces. */}
          <span
            aria-hidden
            style={{
              position: 'absolute',
              top: 0,
              left: 8,
              right: 8,
              height: 1,
              pointerEvents: 'none',
              background: 'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.12), transparent)',
            }}
          />

          {/* Resize handle on the left edge — 6px wide, full height,
              col-resize cursor. Hover reveals a faint accent stripe so
              the affordance is discoverable without being noisy.
              `WebkitAppRegion: no-drag` keeps the titlebar from eating
              pointer-down events. */}
          {onResizeStart && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize chat pane"
              onPointerDown={onResizeStart}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                bottom: 0,
                width: 6,
                cursor: 'col-resize',
                zIndex: 60,
                WebkitAppRegion: 'no-drag',
              } as React.CSSProperties}
              onMouseEnter={(e) => {
                const stripe = e.currentTarget.querySelector('span');
                if (stripe) (stripe as HTMLElement).style.opacity = '1';
              }}
              onMouseLeave={(e) => {
                const stripe = e.currentTarget.querySelector('span');
                if (stripe) (stripe as HTMLElement).style.opacity = '0';
              }}
            >
              <span
                aria-hidden
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: 1,
                  width: 2,
                  background: 'var(--accent)',
                  opacity: 0,
                  transition: 'opacity 0.18s var(--ease-out-quart)',
                  pointerEvents: 'none',
                }}
              />
            </div>
          )}

          <div
            ref={scrollRef}
            className="chat-pane-scroll"
            style={{
              // The pane's name block moved to the foot, so the history has
              // the whole column above it: from the top of the pane down to
              // the band that matches the input bar.
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: footH,
              overflowY: 'auto',
              overflowX: 'hidden',
              // Wider horizontal padding (18 vs 14) so neither user nor
              // assistant text crowds the pane edges. The top clears the
              // titlebar's line so the first message does not start against
              // the window's edge.
              padding: '58px 18px 14px',
              // Scrolled text dissolves at both ends instead of being cut
              // off on the window's edge at the top and the foot's at the
              // bottom. The top fade is the longer of the two because that
              // is where a scrolled thread runs out.
              WebkitMaskImage:
                'linear-gradient(180deg, transparent 0, #000 40px, #000 calc(100% - 26px), transparent 100%)',
              maskImage:
                'linear-gradient(180deg, transparent 0, #000 40px, #000 calc(100% - 26px), transparent 100%)',
              // Custom thin scrollbar — see styles.css scoped class.
              scrollbarGutter: 'stable both-edges',
            }}
          >
            {items.length === 0 ? (
              <EmptyState />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <AnimatePresence initial={false}>
                  {items.map((it, i) => {
                    const prev = items[i - 1];
                    if (it.kind === 'tool') {
                      // Tool event — its own row in the stack at the
                      // moment it fired. Pulsing dot only on the most
                      // recent one while escalation is still running.
                      return (
                        <ToolEventRow
                          key={`tool-${it.event.id}`}
                          label={it.event.label}
                          live={!!escalating && it.event.id === latestToolId}
                          marginTop={i === 0 ? 0 : 6}
                        />
                      );
                    }
                    // Spacing rhythm without bubbles — the visual
                    // "turn boundary" now comes from spacing alone, so
                    // role transitions get more breath than continuations.
                    //   user → assistant  : 10 (close follow, she's replying)
                    //   assistant → user  : 22 (boundary, new question lifting)
                    //   tool   → assistant: 8  (tight, the result is hers)
                    //   same role chain   : 4  (rare; streaming partials, ack)
                    const t = it.turn;
                    const prevIsUser =
                      prev && prev.kind === 'turn' && prev.turn.role === 'user';
                    const prevIsAssistant =
                      prev && prev.kind === 'turn' && prev.turn.role === 'assistant';
                    const prevIsTool = prev && prev.kind === 'tool';
                    const sameRole =
                      prev && prev.kind === 'turn' && prev.turn.role === t.role;
                    let top = 14;
                    if (i === 0)                                    top = 0;
                    else if (sameRole)                              top = 4;
                    else if (prevIsTool && t.role === 'assistant')  top = 8;
                    else if (prevIsUser && t.role === 'assistant')  top = 10;
                    else if (prevIsAssistant && t.role === 'user')  top = 22;
                    return (
                      <MessageRow
                        key={`turn-${t.ts}`}
                        turn={t}
                        marginTop={top}
                      />
                    );
                  })}
                </AnimatePresence>
              </div>
            )}
          </div>

          {/* Browse. Sits above the foot inside the pane, because a menu
              that escapes a 320px column has nowhere to go. */}
          {browsing && chats && chats.length > 0 && (
            <>
              <div
                onClick={() => setBrowsing(false)}
                style={{ position: 'absolute', inset: 0, zIndex: 4 }}
              />
              <div
                style={{
                  position: 'absolute',
                  left: 10,
                  right: 10,
                  bottom: barHeight + 24,
                  maxHeight: '58%',
                  overflowY: 'auto',
                  zIndex: 5,
                  borderRadius: 14,
                  background: 'var(--glass-bg-panel, rgba(40, 48, 65, 0.82))',
                  border: '1px solid rgba(255,255,255,0.10)',
                  backdropFilter: 'blur(32px) saturate(1.6)',
                  WebkitBackdropFilter: 'blur(32px) saturate(1.6)',
                  boxShadow: '0 18px 44px -18px rgba(0,0,0,0.7)',
                  padding: 6,
                }}
              >
                {chats.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      borderRadius: 9,
                      background: c.id === currentChatId ? 'rgba(255,255,255,0.07)' : 'transparent',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => { onSwitchChat?.(c.id); setBrowsing(false); }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        textAlign: 'left',
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--text-primary)',
                        font: 'inherit',
                        fontSize: 13,
                        padding: '9px 4px 9px 10px',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {c.name}
                      <span style={{ color: 'var(--text-ghost)', fontSize: 11, marginLeft: 8 }}>
                        {ago(c.updatedAt)}
                      </span>
                    </button>
                    {chats.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteChat?.(c.id)}
                        aria-label={`Delete ${c.name}`}
                        title="Delete"
                        style={{
                          flex: 'none',
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--text-ghost)',
                          cursor: 'pointer',
                          padding: '6px 8px',
                          display: 'inline-flex',
                        }}
                      >
                        <X size={13} strokeWidth={2} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}

          {/* The foot. Whose conversation this is and what it is called,
              named at the bottom of its own column rather than the top, in a
              band built to the input bar's measured height so the two
              bottoms sit on one line across the window and the history has a
              floor to start above. Right aligned, so the column has an edge
              to read down and the controls sit under the pane's own side.
              No close button: the edge handle already does that. */}
          <div
            style={{
              position: 'absolute',
              left: 18,
              right: 18,
              // The bar's own box, not the band: the band includes the bar's
              // 16px bottom margin, and centring in that would sit the name
              // a few pixels below the bar's own centre line.
              bottom: 16,
              height: barHeight,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'flex-end',
              // ONE rhythm for the three rows. Each row below is trimmed to
              // its own text: no padding, no border in the flow, line-height
              // pinned, so this gap is the only vertical space there is and
              // the three sit evenly. They used to disagree by a few pixels
              // each, which is what read as irregular.
              gap: FOOT_GAP,
              zIndex: 6,
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                gap: FOOT_GAP,
                minWidth: 0,
                width: '100%',
              }}
            >
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 500,
                  letterSpacing: '0.01em',
                  lineHeight: 1,
                  color: 'var(--text-ghost)',
                }}
              >
                {personaName}
              </span>

              {renaming ? (
                // Editing keeps the title exactly where it was reading:
                // same size, same weight, same right edge. Only a rule
                // appears under it, so the name does not jump into a box
                // and back out again.
                <input
                  autoFocus
                  className="chat-name-input"
                  defaultValue={openChat?.name ?? ''}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => {
                    if (openChat) onRenameChat?.(openChat.id, e.currentTarget.value);
                    setRenaming(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') setRenaming(false);
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'right',
                    background: 'transparent',
                    border: 'none',
                    borderRadius: 0,
                    boxShadow: 'inset 0 -1px 0 color-mix(in srgb, var(--accent) 60%, transparent)',
                    color: 'var(--text-primary)',
                    font: 'inherit',
                    fontSize: 18,
                    fontWeight: 500,
                    lineHeight: 1.15,
                    letterSpacing: '-0.02em',
                    padding: 0,
                    outline: 'none',
                    caretColor: 'var(--accent)',
                  }}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setRenaming(true)}
                  title="Rename this conversation"
                  style={{
                    maxWidth: '100%',
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    color: 'var(--text-primary)',
                    font: 'inherit',
                    fontSize: 18,
                    fontWeight: 500,
                    lineHeight: 1.15,
                    letterSpacing: '-0.02em',
                    textAlign: 'right',
                    cursor: 'text',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    transition: 'box-shadow 0.15s var(--ease-out-quart)',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.boxShadow = 'inset 0 -1px 0 rgba(255,255,255,0.18)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.boxShadow = 'none';
                  }}
                >
                  {openChat?.name ?? personaName}
                </button>
              )}
            </div>

            {/* A 30px button around a 17px glyph carries ~6px of air inside
                it, which lands on top of the gap above and makes this row
                look further from the name than the name is from the eyebrow.
                The pull-up spends that air so the three rows read evenly.
                The right pull does the same horizontally, putting the last
                glyph on the same edge as the text rather than its box. */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                marginTop: -6,
                marginRight: -7,
              }}
            >
              <FootAction label="Clear this conversation" onClick={onResetChat}>
                <RotateCcw size={17} strokeWidth={2} />
              </FootAction>
              <FootAction label="New conversation" onClick={onNewChat}>
                <Plus size={18} strokeWidth={2} />
              </FootAction>
              <FootAction
                label="Browse conversations"
                onClick={() => setBrowsing((b) => !b)}
                active={browsing}
              >
                <MessagesSquare size={17} strokeWidth={2} />
              </FootAction>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

// ---------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------

/** Rendered as a SIBLING of <ChatPane> from App.tsx (not as its
 *  child) so its z-index escapes the pane's stacking context. The
 *  header needs to stack above the Titlebar (z 50) so the close
 *  button isn't swallowed by the titlebar's drag region — that's
 *  impossible to achieve from inside the pane (parent's z-35 caps
 *  any descendant's effective stacking). */
function MessageRow({
  turn,
  marginTop,
}: {
  turn: Turn;
  marginTop: number;
}) {
  if (turn.role === 'user') {
    // User: pill bubble, right-aligned. Soft white-alpha so it reads
    // as a quiet glass tag over the stream rather than competing with
    // the warm-coal chrome. Asymmetric: assistant stays bubble-less
    // (plain left-aligned text) so the role distinction is "you
    // speak in a tag, she speaks in a sentence" — keeps the surface
    // editorial while marking your turns clearly.
    return (
      <div
        style={{
          marginTop,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          gap: 6,
        }}
      >
        {turn.article && (
          /* A shared news article: source and headline, opens the page. */
          <button
            type="button"
            onClick={() => { if (turn.article?.url) window.open(turn.article.url, '_blank', 'noopener,noreferrer'); }}
            title="Open the article"
            style={{
              maxWidth: '78%',
              display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3,
              padding: '8px 12px', textAlign: 'left',
              background: 'rgba(255, 255, 255, 0.05)',
              border: '1px solid rgba(255, 255, 255, 0.06)',
              borderRadius: 12,
              fontFamily: 'inherit', color: 'var(--text-primary)', cursor: 'pointer',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-secondary)' }}>
              <Newspaper size={12} strokeWidth={2.2} aria-hidden />
              {turn.article.source}
            </span>
            <span style={{ fontSize: 13, fontWeight: 500, lineHeight: 1.35, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {turn.article.title}
            </span>
          </button>
        )}
        {turn.images && turn.images.length > 0 && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 4,
              justifyContent: 'flex-end',
              maxWidth: '78%',
            }}
          >
            {turn.images.map((b64, i) => (
              <img
                key={i}
                src={`data:image/png;base64,${b64}`}
                alt=""
                style={{
                  maxWidth: 132,
                  maxHeight: 132,
                  width: 'auto',
                  height: 'auto',
                  borderRadius: 8,
                  objectFit: 'cover',
                  display: 'block',
                  border: '1px solid rgba(255, 255, 255, 0.06)',
                }}
              />
            ))}
          </div>
        )}
        {turn.content && (
          <div
            style={{
              maxWidth: '78%',
              padding: '8px 14px',
              background: 'rgba(255, 255, 255, 0.08)',
              border: '1px solid rgba(255, 255, 255, 0.06)',
              borderRadius: 18,
              color: 'var(--text-primary)',
              fontSize: 13,
              fontWeight: 500,
              lineHeight: 1.45,
              letterSpacing: '-0.003em',
              textAlign: 'left',
              wordBreak: 'break-word',
              whiteSpace: 'pre-wrap',
            }}
          >
            {turn.content}
          </div>
        )}
      </div>
    );
  }

  // Assistant: plain left-aligned text, regular weight (400). The
  // weight + alignment contrast against the user line (right, 500)
  // is enough directional cue without bubbles or chrome. Max width
  // gives the line a comfortable measure rather than sprawling
  // edge-to-edge in a wide pane. Citations from any web_search call
  // land below as an editorial "via X · Y · Z" footnote.
  return (
    <div
      style={{
        marginTop,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
      }}
    >
      <div
        style={{
          maxWidth: '94%',
          color: 'var(--text-primary)',
          fontSize: 13,
          fontWeight: 400,
          lineHeight: 1.55,
          letterSpacing: '-0.003em',
          wordBreak: 'break-word',
          whiteSpace: 'pre-wrap',
        }}
      >
        {turn.content}
      </div>
      {turn.sources && turn.sources.length > 0 && (
        <SourceChips sources={turn.sources} />
      )}
    </div>
  );
}

function SourceChips({ sources }: { sources: NonNullable<Turn['sources']> }) {
  // Hosts only, deduped, capped at 4 — the user reads names, not URLs.
  // Vertex grounding-redirect URIs all resolve to vertexaisearch.cloud.google.com,
  // which is useless attribution; fall back to the title in that case.
  const items = sources.map(s => {
    let host = '';
    try { host = new URL(s.uri).hostname.replace(/^www\./, ''); } catch {}
    const isVertex = host.includes('vertexaisearch.cloud.google.com');
    return {
      uri: s.uri,
      label: isVertex ? (s.title || host) : (host || s.title || s.uri),
    };
  });
  const seen = new Set<string>();
  const unique = items.filter(it => {
    if (seen.has(it.label)) return false;
    seen.add(it.label);
    return true;
  }).slice(0, 4);
  if (unique.length === 0) return null;
  return (
    <div
      style={{
        marginTop: 8,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 0,
        fontSize: 10.5,
        color: 'var(--text-ghost)',
        letterSpacing: '0.005em',
      }}
    >
      <span style={{ marginRight: 6 }}>via</span>
      {unique.map((s, i) => (
        <span key={i} style={{ display: 'inline-flex', alignItems: 'center' }}>
          <a
            href={s.uri}
            target="_blank"
            rel="noreferrer noopener"
            title={s.uri}
            style={{
              color: 'var(--text-secondary)',
              textDecoration: 'none',
              cursor: 'pointer',
              borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
              transition: 'border-color var(--duration-fast) var(--ease-out-quart), color var(--duration-fast) var(--ease-out-quart)',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = 'var(--text-primary)';
              e.currentTarget.style.borderBottomColor = 'rgba(255, 255, 255, 0.22)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = 'var(--text-secondary)';
              e.currentTarget.style.borderBottomColor = 'rgba(255, 255, 255, 0.08)';
            }}
          >
            {s.label}
          </a>
          {i < unique.length - 1 && (
            <span aria-hidden style={{ margin: '0 6px', color: 'var(--text-ghost)' }}>·</span>
          )}
        </span>
      ))}
    </div>
  );
}

// One tool event in the chat stack. Plain italic text, no chip, no
// dot. Reads as quiet metadata in the conversation flow. While the
// tool is the most recent AND escalation is still running, the text
// pulses softly so the user can tell which step is currently active.
// Past tool events sit static at a low opacity.
function ToolEventRow({
  label,
  live,
  marginTop,
}: {
  label: string;
  live: boolean;
  marginTop: number;
}) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 3 }}
      animate={{ opacity: live ? 1 : 0.62, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      style={{
        marginTop,
        display: 'flex',
        alignItems: 'center',
        gap: 7,
        // Tiny left inset so tool rows visually nest under the
        // assistant turns above them rather than competing for the
        // same starting edge.
        paddingLeft: 4,
      }}
    >
      {/* Accent-tinted ripple loader on the row that's currently active. */}
      {live && <PulseGrid size={14} style={{ marginBottom: 1 }} />}
      <motion.span
        animate={live ? { opacity: [0.6, 0.95, 0.6] } : { opacity: 1 }}
        transition={
          live
            ? { duration: 1.6, repeat: Infinity, ease: 'easeInOut' }
            : { duration: 0.2 }
        }
        style={{
          fontSize: 12,
          fontStyle: 'italic',
          color: 'var(--text-secondary)',
          letterSpacing: '0.005em',
        }}
      >
        {label}
      </motion.span>
    </motion.div>
  );
}

// ---------------------------------------------------------------------
// Empty state
// ---------------------------------------------------------------------

function EmptyState() {
  return (
    <div
      style={{
        height: '100%',
        minHeight: 220,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        padding: '24px 16px',
        textAlign: 'center',
      }}
    >
      {/* Slow-breathing ember dot. The thin horizontal stripe felt
          mid-loading; a single softly-pulsing dot reads as "the room
          is ready when you are" without implying anything's working. */}
      <span
        aria-hidden
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          background: 'var(--accent)',
          opacity: 0.62,
          boxShadow: '0 0 14px rgba(196, 68, 68, 0.45)',
          animation: 'voice-breathing 3.6s ease-in-out infinite',
        }}
      />
      <div
        style={{
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '0.16em',
          textTransform: 'uppercase',
          color: 'var(--text-ghost)',
        }}
      >
        Conversation
      </div>
      <div
        style={{
          fontSize: 13,
          color: 'var(--text-secondary)',
          letterSpacing: '-0.005em',
          lineHeight: 1.5,
          maxWidth: 220,
        }}
      >
        Whatever you say lands here, paired with what comes back.
      </div>
    </div>
  );
}

/** The handle on the right edge of the stage that opens and closes the
 *  history. It sits halfway down, welded to the edge it acts on: the
 *  window's own edge while the history is closed, the divider between her
 *  and the history once it is open, because the window grows to hold the
 *  pane rather than taking the room out of the stage.
 *
 *  The chevron points the way the window's edge is about to travel: right
 *  to push it out and make room for the history, left to pull it back in.
 *
 *  The glyph alone, with no surface under it: a panel of glass parked over
 *  her shoulder is a permanent object in the frame, and the chevron says
 *  everything the panel was saying. It keeps a drop shadow so it holds
 *  against a bright shirt, a hit area far bigger than it draws, and a glass
 *  backing that fades in under the cursor so it still feels like a control. */
/** One of the foot's small controls. Ghost at rest so the three of them
 *  read as a quiet row under the name rather than a toolbar. */
function FootAction({
  label,
  onClick,
  active,
  children,
}: {
  label: string;
  onClick?: () => void;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      style={{
        width: 30,
        height: 30,
        borderRadius: 8,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: active ? 'rgba(255,255,255,0.09)' : 'transparent',
        border: 'none',
        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
        cursor: 'pointer',
        padding: 0,
        transition: 'background 0.15s var(--ease-out-quart), color 0.15s var(--ease-out-quart)',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = 'rgba(255,255,255,0.09)';
        e.currentTarget.style.color = 'var(--text-primary)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = active ? 'rgba(255,255,255,0.09)' : 'transparent';
        e.currentTarget.style.color = active ? 'var(--text-primary)' : 'var(--text-secondary)';
      }}
    >
      {children}
    </button>
  );
}

export function ChatPaneEdgeTab({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  const Icon = open ? ChevronLeft : ChevronRight;
  const [lit, setLit] = useState(false);
  return (
    <button
      type="button"
      onClick={onToggle}
      onMouseEnter={() => setLit(true)}
      onMouseLeave={() => setLit(false)}
      onFocus={() => setLit(true)}
      onBlur={() => setLit(false)}
      aria-label={open ? 'Close chat history' : 'Open chat history'}
      aria-expanded={open}
      title={open ? 'Close chat history' : 'Open chat history'}
      style={{
        position: 'absolute',
        right: 0,
        // The whole edge is the control, not just the glyph: a tall strip
        // you can throw the cursor at without aiming, which lights up in one
        // piece so it reads as a single thing you are about to click. Inset
        // by 120 top and bottom, which keeps the chevron on the true centre
        // line of the window while leaving the titlebar and the input bar
        // their own space.
        top: 120,
        bottom: 120,
        width: 52,
        background: 'transparent',
        border: 'none',
        padding: '0 7px 0 0',
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        // The glyph stays near the edge it belongs to; the extra width is
        // room for the glow to dissolve, not room around the chevron.
        justifyContent: 'flex-end',
        pointerEvents: 'auto',
        WebkitAppRegion: 'no-drag',
      } as React.CSSProperties}
    >
      {/* Three layers, and none of them is a rectangle.
          
          The GLOW is an ellipse pinned to the window's edge and centred on
          the chevron, so the light has a source instead of being a column
          of even grey. The same ellipse masks the blur, which is the part
          that matters: a backdrop-filter on a box keeps the box's shape
          whatever you paint on it, so without the mask there is still a
          rectangle there, just a blurred one. */}
      <span
        aria-hidden
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage:
            'radial-gradient(135% 54% at 100% 50%, rgba(40,48,65,0.92) 0%, rgba(40,48,65,0.46) 36%, rgba(40,48,65,0) 74%)',
          backdropFilter: 'blur(18px) saturate(1.55)',
          WebkitBackdropFilter: 'blur(18px) saturate(1.55)',
          WebkitMaskImage:
            'radial-gradient(135% 54% at 100% 50%, #000 0%, #000 40%, transparent 78%)',
          maskImage:
            'radial-gradient(135% 54% at 100% 50%, #000 0%, #000 40%, transparent 78%)',
          opacity: lit ? 1 : 0,
          transition: 'opacity 0.26s var(--ease-out-quart)',
          pointerEvents: 'none',
        }}
      />
      {/* The RAIL: a line of light on the window's own edge, brightest at
          the chevron and gone by both ends, growing out from the middle as
          it arrives. A uniform 1px border would just be a border. */}
      <span
        aria-hidden
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          right: 0,
          width: 1.5,
          backgroundImage:
            'linear-gradient(180deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.34) 50%, rgba(255,255,255,0) 100%)',
          opacity: lit ? 1 : 0,
          transform: `scaleY(${lit ? 1 : 0.55})`,
          transformOrigin: 'center',
          transition:
            'opacity 0.26s var(--ease-out-quart), transform 0.34s var(--ease-out-quart)',
          pointerEvents: 'none',
        }}
      />
      <Icon
        size={22}
        strokeWidth={2.75}
        style={{
          position: 'relative',
          color: 'var(--text-primary)',
          opacity: lit ? 1 : 0.92,
          // A lean, not a jump: two pixels the way the window's edge is
          // about to travel, so the glyph answers the cursor and says which
          // direction this is going before it goes.
          transform: `translateX(${lit ? (open ? -2 : 2) : 0}px)`,
          // No surface under it, so the glyph carries its own contrast the
          // way the hover-only widget labels do (DESIGN.md: text-shadow over
          // backdrop where possible).
          filter: 'drop-shadow(0 1px 4px rgba(0,0,0,0.9)) drop-shadow(0 0 10px rgba(0,0,0,0.55))',
          transition:
            'opacity 0.2s var(--ease-out-quart), transform 0.32s var(--ease-out-quart)',
        }}
      />
    </button>
  );
}
