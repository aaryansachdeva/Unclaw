import { useEffect, useState, type RefObject } from 'react';

/** Width of an element, following resizes (the canvases draw at the column's width). */
export function useWidth(ref: RefObject<HTMLElement | null>, fallback = 700): number {
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const ro = new ResizeObserver(() => setW(Math.max(320, Math.floor(el.clientWidth))));
    ro.observe(el); setW(Math.max(320, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, [ref]);
  return w;
}
