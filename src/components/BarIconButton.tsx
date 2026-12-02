// A quiet icon button for the input bar's left group, styled like the chat-history toggle beside it: 32 px, no
// surface at rest, frosted hover, a lit surface while its panel is open. The wardrobe and camera-framing controls
// moved here from the floating cluster over the character's shoulder (2026-12-02) so the stream's right side stays
// free for the spoken transcript.

import { forwardRef, useState, type ReactNode } from 'react';

interface BarIconButtonProps {
  label: string;
  onClick: () => void;
  active?: boolean;
  children: ReactNode;
  /** Marks the button as a sheet trigger so the sheet's outside-click handling ignores it. */
  sheetTrigger?: boolean;
}

export const BarIconButton = forwardRef<HTMLButtonElement, BarIconButtonProps>(function BarIconButton(
  { label, onClick, active = false, children, sheetTrigger = false },
  ref,
) {
  const [hover, setHover] = useState(false);
  const lit = active || hover;
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      {...(sheetTrigger ? { 'data-sheet-trigger': true } : {})}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        flexShrink: 0,
        width: 32,
        height: 32,
        borderRadius: 8,
        padding: 0,
        background: lit ? 'var(--glass-bg-hover)' : 'transparent',
        border: 'none',
        color: lit ? 'var(--text-primary)' : 'var(--text-secondary)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        fontFamily: 'inherit',
        transition: 'all 0.15s var(--ease-out-quart)',
      }}
    >
      {children}
    </button>
  );
});
