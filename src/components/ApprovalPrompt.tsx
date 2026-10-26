// Tool approval card. Soul holds every acting tool call (code, shell, file
// writes, mouse and keyboard, the user's Chrome, a user MCP tool that is not
// read-only) until the user answers here. The card shows the exact action
// (the command, the path, the host) and offers Deny / Allow once, plus
// "Always allow this tool" where soul permits it (never for code, shell or
// the mouse and keyboard). Soul denies on its own when the time runs out.
//
// Material: the panel tier of the one frosted-slate glass, like an opened
// widget panel. Accent only on the primary action. Mounted at the top level
// above the stream lease overlay, so a request made from the Chrome side
// panel is still answerable here.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ShieldCheck } from 'lucide-react';
import {
  decideApproval,
  pollPendingApprovals,
  resetApprovalToken,
  type ApprovalDecision,
  type PendingApproval,
} from '../services/approvals';
import { subscribeSoulPorts } from '../services/soulBase';

const SPRING = { type: 'spring' as const, stiffness: 420, damping: 34 };
const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

function usePendingApprovals(): [PendingApproval[], (id: string) => void] {
  const [pending, setPending] = useState<PendingApproval[]>([]);
  const gen = useRef(0);

  useEffect(() => {
    let alive = true;
    const loop = async (myGen: number) => {
      while (alive && myGen === gen.current) {
        const got = await pollPendingApprovals(20);
        if (!alive || myGen !== gen.current) return;
        if (got === null) {
          // Soul unreachable (booting, restarting): back off, keep trying.
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }
        setPending(got);
        // Something is open: the server answers at once while it stays
        // open, so pace re-polls instead of spinning.
        if (got.length) await new Promise((r) => setTimeout(r, 900));
      }
    };
    void loop(gen.current);
    // Soul respawned on new ports: restart the loop against the new base.
    const unsub = subscribeSoulPorts(() => {
      resetApprovalToken();
      gen.current += 1;
      setPending([]);
      void loop(gen.current);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  const drop = useCallback((id: string) => {
    setPending((p) => p.filter((x) => x.id !== id));
  }, []);
  return [pending, drop];
}

function Countdown({ createdAt, expiresAt }: { createdAt: number; expiresAt: number }) {
  // Soul's clock is the same machine's clock.
  const total = Math.max(1, expiresAt - createdAt);
  const left = Math.max(0, expiresAt - Date.now() / 1000);
  return (
    <motion.div
      aria-hidden
      initial={{ scaleX: left / total }}
      animate={{ scaleX: 0 }}
      transition={{ duration: left, ease: 'linear' }}
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        height: 1,
        transformOrigin: 'left center',
        background: 'rgba(255, 255, 255, 0.18)',
      }}
    />
  );
}

export function ApprovalPrompt() {
  const [pending, drop] = usePendingApprovals();
  const [always, setAlways] = useState(false);
  const [busy, setBusy] = useState(false);
  const current = pending[0];

  useEffect(() => {
    setAlways(false);
  }, [current?.id]);

  const answer = useCallback(
    async (decision: ApprovalDecision) => {
      if (!current || busy) return;
      setBusy(true);
      const d: ApprovalDecision =
        decision === 'allow_once' && always && current.allow_always ? 'allow_always' : decision;
      try {
        await decideApproval(current.id, d);
      } finally {
        drop(current.id);
        setBusy(false);
      }
    },
    [current, busy, always, drop],
  );

  // Escape declines, like closing any sheet. Nothing approves by key: an
  // Enter meant for the chat box must never run code.
  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        void answer('deny');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, answer]);

  return (
    <div
      style={{
        position: 'absolute',
        left: 16,
        right: 16,
        bottom: 84,
        zIndex: 9500,
        pointerEvents: 'none',
      }}
    >
      <AnimatePresence mode="wait">
        {current && (
          <motion.div
            key={current.id}
            role="alertdialog"
            aria-labelledby={`approval-title-${current.id}`}
            aria-describedby={`approval-detail-${current.id}`}
            initial={{ opacity: 0, y: 10, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.99, transition: { duration: 0.18, ease: EASE_OUT_EXPO } }}
            transition={SPRING}
            style={{
              position: 'relative',
              overflow: 'hidden',
              pointerEvents: 'auto',
              padding: '14px 16px 14px',
              borderRadius: 'var(--radius-xl, 16px)',
              background: 'var(--glass-bg-panel)',
              backdropFilter: 'var(--glass-blur)',
              WebkitBackdropFilter: 'var(--glass-blur)',
              border: '1px solid var(--glass-border)',
              boxShadow:
                '0 1px 0 rgba(255,255,255,0.06) inset, 0 30px 70px -16px rgba(0,0,0,0.62), 0 14px 32px -10px rgba(0,0,0,0.45)',
            }}
          >
            <div className="flex items-center gap-2" style={{ marginBottom: 6 }}>
              <ShieldCheck size={13} strokeWidth={2} aria-hidden style={{ color: 'var(--text-ghost)' }} />
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  letterSpacing: '0.04em',
                  color: 'var(--text-ghost)',
                }}
              >
                Needs your OK{current.group ? `, ${current.group}` : ''}
              </span>
              {pending.length > 1 && (
                <span style={{ marginLeft: 'auto', fontSize: 10.5, fontWeight: 500, color: 'var(--text-ghost)' }}>
                  1 of {pending.length}
                </span>
              )}
            </div>

            <div
              id={`approval-title-${current.id}`}
              style={{
                fontSize: 13.5,
                fontWeight: 500,
                lineHeight: 1.4,
                letterSpacing: '-0.005em',
                color: 'var(--text-primary)',
                marginBottom: 8,
              }}
            >
              {current.title}
            </div>

            {current.detail && (
              <div
                id={`approval-detail-${current.id}`}
                tabIndex={0}
                style={{
                  maxHeight: 168,
                  overflowY: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  userSelect: 'text',
                  fontSize: 12,
                  lineHeight: 1.45,
                  color: 'var(--text-secondary)',
                  background: 'rgba(255, 255, 255, 0.04)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 8,
                  padding: '8px 10px',
                  marginBottom: 12,
                }}
              >
                {current.detail}
              </div>
            )}

            <div className="flex items-center gap-2">
              {current.allow_always ? (
                <label
                  className="flex items-center gap-2"
                  style={{ cursor: 'pointer', fontSize: 11, fontWeight: 500, color: 'var(--text-secondary)', userSelect: 'none' }}
                >
                  <button
                    type="button"
                    role="switch"
                    aria-checked={always}
                    onClick={() => setAlways((v) => !v)}
                    style={{
                      position: 'relative',
                      width: 28,
                      height: 16,
                      borderRadius: 8,
                      border: always ? '1px solid rgba(255, 200, 190, 0.35)' : '1px solid transparent',
                      background: always ? 'var(--accent)' : 'rgba(255, 255, 255, 0.10)',
                      transition: 'background 0.16s var(--ease-out-quart)',
                      flexShrink: 0,
                    }}
                  >
                    <motion.span
                      aria-hidden
                      animate={{ x: always ? 12 : 0 }}
                      transition={{ type: 'spring', stiffness: 520, damping: 36 }}
                      style={{
                        position: 'absolute',
                        top: 1,
                        left: 1,
                        width: 12,
                        height: 12,
                        borderRadius: 6,
                        background: '#fff',
                        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.35)',
                      }}
                    />
                  </button>
                  Always allow this tool
                </label>
              ) : (
                <span style={{ fontSize: 10.5, fontWeight: 500, color: 'var(--text-ghost)' }}>
                  Asks every time
                </span>
              )}

              <div className="flex items-center gap-2" style={{ marginLeft: 'auto' }}>
                <button
                  type="button"
                  className="approval-btn approval-btn-ghost"
                  disabled={busy}
                  onClick={() => void answer('deny')}
                >
                  Deny
                </button>
                <button
                  type="button"
                  className="approval-btn approval-btn-primary"
                  disabled={busy}
                  onClick={() => void answer('allow_once')}
                >
                  {always && current.allow_always ? 'Always allow' : 'Allow once'}
                </button>
              </div>
            </div>

            <Countdown createdAt={current.created_at} expiresAt={current.expires_at} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
