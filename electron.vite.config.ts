import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
import { readFileSync } from 'fs';

const pkg = JSON.parse(
  readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'),
) as { version: string };

// Content Security Policy for the renderer (SECURITY, audit Low "no CSP").
// Injected as a <meta> so it applies to the file:// page in packaged builds,
// where response headers do not exist. What it has to allow:
//   scripts   our bundle only; 'wasm-unsafe-eval' compiles the ORT (VAD) and
//             MediaPipe wasm. No remote script, no eval.
//   styles    React and Framer Motion write style attributes, hence inline.
//   fonts     Plus Jakarta Sans is bundled (@fontsource); small files inline
//             as data:.
//   connect   soul (HTTP + WS) on loopback ports, the store and auth Workers.
//   img       news thumbnails and avatars come from arbitrary https hosts;
//             soul serves images on loopback; blob:/data: for previews.
//   media     voice playback from blob:/data:, soul audio on loopback; the
//             stream itself is a MediaStream, which CSP does not govern.
// Dev adds what Vite needs (the React refresh preamble is an inline script,
// HMR is a websocket to the dev server).
function rendererCsp(dev: boolean): string {
  const loopback = 'http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:*';
  const directives: Record<string, string> = {
    'default-src': "'self'",
    // blob: only in web renderer mode: the in-page engine's audio worklet module is created as a blob URL.
    'script-src': `'self' 'wasm-unsafe-eval'${dev ? " 'unsafe-inline'" : ''}${process.env.UNCLAW_RENDERER === 'web' ? ' blob:' : ''}`,
    'style-src': "'self' 'unsafe-inline'",
    'font-src': "'self' data:",
    'img-src': "'self' data: blob: https: http://127.0.0.1:* http://localhost:*",
    'media-src': "'self' data: blob: mediastream: http://127.0.0.1:* http://localhost:*",
    'connect-src': `'self' ${loopback} https://store.unclaw.io https://api.unclaw.io data: blob:`,
    'worker-src': "'self' blob:",
    'frame-src': "'none'",
    'object-src': "'none'",
    'base-uri': "'self'",
    'form-action': "'none'",
  };
  return Object.entries(directives).map(([k, v]) => `${k} ${v}`).join('; ');
}

function cspPlugin(): Plugin {
  return {
    name: 'unclaw-csp',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const meta = `<meta http-equiv="Content-Security-Policy" content="${rendererCsp(!!ctx.server)}" />`;
        return html.replace('<!-- CSP -->', meta);
      },
    },
  };
}

export default defineConfig({
  main: {
    build: {
      outDir: 'dist/electron',
      lib: {
        entry: path.resolve(__dirname, 'electron/main.ts'),
      },
    },
  },
  preload: {
    build: {
      outDir: 'dist/preload',
      lib: {
        entry: path.resolve(__dirname, 'electron/preload.ts'),
      },
    },
  },
  renderer: {
    root: 'src',
    // `root: 'src'` makes Vite default publicDir to `src/public`, but our
    // static assets (Silero ONNX model, AudioWorklet, onnxruntime-web wasm
    // files) live at the project root in `public/`. Point Vite there so
    // they're reachable as `/silero_vad.onnx`, `/voice-worklet.js`, etc.
    publicDir: path.resolve(__dirname, 'public'),
    // Web renderer mode in dev (UNCLAW_RENDERER=web): the in-page engine loads its binaries and content from this
    // page's own origin (its worker threads must be same-origin), so the dev server forwards those paths to the
    // UnclawWeb sandbox file server. UNCLAW_WEB_ENGINE_SERVER overrides where that server is.
    server: process.env.UNCLAW_RENDERER === 'web' ? {
      proxy: {
        '/web/': process.env.UNCLAW_WEB_ENGINE_SERVER || 'http://127.0.0.1:8096',
        '/staging/': process.env.UNCLAW_WEB_ENGINE_SERVER || 'http://127.0.0.1:8096',
      },
    } : undefined,
    build: {
      outDir: path.resolve(__dirname, 'dist/renderer'),
      rollupOptions: {
        input: path.resolve(__dirname, 'src/index.html'),
      },
    },
    plugins: [cspPlugin(), react(), tailwindcss()],
    define: {
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version),
    },
  },
});
