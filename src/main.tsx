import { createRoot } from 'react-dom/client';
import { lazy, Suspense } from 'react';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
// Plus Jakarta Sans ships inside the bundle (no Google Fonts request), so the
// CSP can keep font-src to 'self' and the UI renders the same offline.
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import './styles.css';

// Dev control center window (electron/controlWindow.ts loads this page at #control, dev builds only).
const ControlCenter = import.meta.env.DEV
  ? lazy(() => import('./control/ControlCenter').then((m) => ({ default: m.ControlCenter })))
  : null;
const isControl = ControlCenter !== null && window.location.hash === '#control';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    {isControl && ControlCenter ? <Suspense fallback={null}><ControlCenter /></Suspense> : <App />}
  </ErrorBoundary>,
);
