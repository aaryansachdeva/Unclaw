// An interval that sleeps while the page is hidden (window minimized, or
// fully covered so Chromium marks it occluded) and, on coming back, runs
// once straight away if a beat was missed, then resumes. For polls whose
// only job is keeping what is on screen fresh: nobody sees the result while
// the window is hidden, so the fetches and the re-renders they cause wait.
//
// Not for anything that must act while hidden. The reminders list poll in
// App.tsx feeds the alert clock (hooks/useReminderAlerts), so it keeps a
// plain interval.

import { useEffect, useRef } from 'react';

export function useVisibleInterval(fn: () => void, ms: number, enabled = true): void {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!enabled) return undefined;
    let id: number | null = null;
    let last = Date.now();
    const run = () => { last = Date.now(); fnRef.current(); };
    const start = () => { if (id == null) id = window.setInterval(run, ms); };
    const stop = () => { if (id != null) { window.clearInterval(id); id = null; } };
    const onVisibility = () => {
      if (document.hidden) { stop(); return; }
      if (Date.now() - last >= ms) run();
      start();
    };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [ms, enabled]);
}
