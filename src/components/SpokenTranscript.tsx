// The conversation, written out down the left of the stage (under the greeting) while the chat pane is closed,
// with the big model's live activity ("thinking", tool calls) as its newest line during an escalation. Her newest reply appears
// word by word as she says it (timing from transcript/spokenTranscript); everything before it stays above, drifting
// up and blurring out towards the top. It floats on the stream with no surface of its own (text-shadow only, the
// "text-shadow over backdrop" principle) and takes no pointer events: the chat pane is the place to read and scroll.
//
// Every word is laid out from the start (unspoken ones invisible), so lines never reflow as words arrive. The column
// slides up by transform so the word being spoken sits on the bottom line, and each word's blur and fade follow its
// height in the column, which makes the top edge dissolve line by line rather than as one block.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import type { Turn } from '../hooks/useChatMemory';
import { getTranscript, subscribeTranscript } from '../transcript/spokenTranscript';
import { PulseGrid } from './PulseGrid';

/** How many recent turns are drawn (older ones are long gone into the blur anyway). */
const MAX_TURNS = 14;
/** Share of the column's height, from the top, over which words blur and fade out. */
const FADE_SHARE = 0.7;
/** Turns before the latest exchange sit back a little; the latest exchange is at full strength. */
const OLDER_OPACITY = 0.62;
const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

const split = (t: string) => t.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);

export function SpokenTranscript({ turns, show, top, bottom, left, status = [] }: {
  turns: Turn[];
  show: boolean;
  /** Highest the column may reach (px from the stage top, below the greeting). */
  top: number;
  /** Bottom edge (px from the stage bottom, above the input bar). */
  bottom: number;
  left: number;
  /** Escalation activity ("thinking", tool calls), shown as the newest line while the big model works. */
  status?: Array<{ id: number; text: string }>;
}) {
  const live = useSyncExternalStore(subscribeTranscript, getTranscript);
  const reduce = useReducedMotion() ?? false;
  const boxRef = useRef<HTMLDivElement>(null);
  const wordRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const statusRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<{ offset: number; height: number; tops: number[] }>({ offset: 0, height: 0, tops: [] });
  const [resizeTick, setResizeTick] = useState(0);

  // Recent turns as word lists; the reply being spoken shows only the words said so far.
  const blocks = useMemo(() => {
    const recent = turns.filter((t) => t.content && t.content.trim()).slice(-MAX_TURNS);
    let liveIdx = -1;
    if (live.text && live.revealed < live.words.length) {
      for (let i = recent.length - 1; i >= 0; i -= 1) {
        if (recent[i].role === 'assistant') { if (recent[i].content.trim() === live.text) liveIdx = i; break; }
      }
    }
    // The latest exchange: from the last user turn on.
    let lastUser = -1;
    for (let i = recent.length - 1; i >= 0; i -= 1) if (recent[i].role === 'user') { lastUser = i; break; }
    let g = 0;
    return recent.map((t, i) => {
      const words = split(t.content);
      const shown = i === liveIdx ? live.revealed : words.length;
      const block = { key: `${t.ts}-${i}`, role: t.role, words, shown, first: g, older: i < lastUser };
      g += words.length;
      return block;
    });
  }, [turns, live]);
  const total = blocks.length ? blocks[blocks.length - 1].first + blocks[blocks.length - 1].words.length : 0;
  // The last word that has been said: the column keeps it on the bottom line.
  const anchor = useMemo(() => {
    for (let b = blocks.length - 1; b >= 0; b -= 1) if (blocks[b].shown > 0) return blocks[b].first + blocks[b].shown - 1;
    return -1;
  }, [blocks]);

  useEffect(() => {
    const on = () => setResizeTick((n) => n + 1);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  // Measure where every word landed, then slide the column so the anchor word is on the bottom line.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const height = box.clientHeight;
    const tops = wordRefs.current.slice(0, total).map((el) => (el ? el.offsetTop : 0));
    // The newest thing said (or the activity line while the big model works) sits on the bottom line.
    const st = statusRef.current;
    const a = anchor >= 0 ? wordRefs.current[anchor] : null;
    const bottomEdge = st ? st.offsetTop + st.offsetHeight : a ? a.offsetTop + a.offsetHeight : 0;
    const offset = Math.max(0, bottomEdge - height);
    setLayout((prev) => (prev.offset === offset && prev.height === height && prev.tops.length === tops.length
      && prev.tops.every((v, i) => v === tops[i]) ? prev : { offset, height, tops }));
  }, [blocks, anchor, total, show, resizeTick, status.length]);

  const fadeZone = Math.max(1, layout.height * FADE_SHARE);
  const wordStyle = (gi: number, said: boolean, older: boolean): CSSProperties => {
    if (!said) return { opacity: 0, filter: reduce ? 'none' : 'blur(4px)', transition: `opacity 0.38s ${EASE}, filter 0.38s ${EASE}` };
    const y = (layout.tops[gi] ?? 0) - layout.offset;
    const t = Math.min(1, Math.max(0, y / fadeZone));
    return {
      opacity: t * t * (3 - 2 * t) * (older ? OLDER_OPACITY : 1),
      filter: reduce || t >= 1 ? 'none' : `blur(${((1 - t) * 4).toFixed(2)}px)`,
      transition: `opacity 0.6s ${EASE}, filter 0.6s ${EASE}`,
    };
  };

  const open = show && blocks.length > 0;
  wordRefs.current.length = total;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0, y: reduce ? 0 : 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: reduce ? 0 : 8 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          style={{
            position: 'absolute',
            left,
            bottom,
            // Grows with the window; never higher than the greeting allows.
            width: 'clamp(280px, 38%, 760px)',
            height: `min(38vh, calc(100% - ${top + bottom}px))`,
            zIndex: 29,
            pointerEvents: 'none',
          }}
        >
          <div ref={boxRef} aria-live="polite" style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
            <div
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: 0,
                transform: `translateY(${-layout.offset}px)`,
                transition: reduce ? 'none' : `transform 0.6s ${EASE}`,
                textShadow: '0 1px 2px rgba(0,0,0,0.55), 0 0 12px rgba(0,0,0,0.3)',
              }}
            >
              {blocks.map((b, bi) => (
                <p
                  key={b.key}
                  style={{
                    margin: bi === 0 ? 0 : '8px 0 0',
                    fontSize: b.role === 'user' ? 11.5 : 12.5,
                    lineHeight: b.role === 'user' ? '16px' : '18px',
                    fontWeight: 500,
                    letterSpacing: '0.005em',
                    color: b.role === 'user' ? 'var(--text-secondary)' : 'var(--text-primary)',
                  }}
                >
                  {b.words.map((w, wi) => {
                    const gi = b.first + wi;
                    return (
                      <span key={wi} ref={(el) => { wordRefs.current[gi] = el; }} style={wordStyle(gi, wi < b.shown, b.older)}>
                        {w}{wi < b.words.length - 1 ? ' ' : ''}
                      </span>
                    );
                  })}
                </p>
              ))}
              <AnimatePresence initial={false}>
                {status.length > 0 && (
                  <motion.div
                    key="status"
                    ref={statusRef}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, transition: { duration: 0.2 } }}
                    transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                    style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 3 }}
                  >
                    {status.map((s, i) => {
                      const newest = i === status.length - 1;
                      return (
                        <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, opacity: newest ? 0.95 : 0.42, transition: `opacity 0.4s ${EASE}` }}>
                          {newest && <PulseGrid size={14} />}
                          <span style={{ fontSize: 12, fontWeight: 500, fontStyle: 'italic', letterSpacing: '0.01em', color: 'var(--text-secondary)' }}>
                            {s.text}
                          </span>
                        </div>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
