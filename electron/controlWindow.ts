// Dev control center window (dev builds only, 2026-12-01): a second window beside the character for playing and
// tuning expressions, gestures, raw Live Link takes, body clips and the neck posture. It renders the same app bundle
// at #control (src/control/), talks to soul directly for face clips, and sends UI descriptors (body clips, posture)
// to the character through the main window ('control:ue' -> main window -> emitUIInteraction), which works for both
// the native stream and the in-page web engine.
//
// Security: registered as the 'control' kind, which may only use soul's port/token channels and 'control:ue'
// (electron/security.ts). Never created in a packaged app.
import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import { registerTrustedWindow } from './security';

let controlWindow: BrowserWindow | null = null;

export function openControlWindow(getMain: () => BrowserWindow | null): void {
  if (app.isPackaged) return;
  if (controlWindow && !controlWindow.isDestroyed()) {
    controlWindow.show();
    controlWindow.focus();
    return;
  }
  const main = getMain();
  const b = main && !main.isDestroyed() ? main.getBounds() : null;
  const width = 1180, height = 820;
  controlWindow = new BrowserWindow({
    width,
    height,
    x: b ? Math.max(0, b.x - width - 12) : undefined,
    y: b ? b.y : undefined,
    title: 'Unclaw Control Center',
    backgroundColor: '#0b0d12',
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: true,
    },
  });
  registerTrustedWindow(controlWindow, 'control');   // navigation/window-open hardening: app 'web-contents-created'
  const base = process.env.ELECTRON_RENDERER_URL;
  if (base) void controlWindow.loadURL(`${base}#control`);
  else void controlWindow.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: 'control' });
  controlWindow.on('closed', () => { controlWindow = null; });
}

/** IPC: the main window opens the control center; the control center sends descriptors to the character. */
export function registerControlIpc(getMain: () => BrowserWindow | null): void {
  if (app.isPackaged) return;
  ipcMain.on('control:open', () => openControlWindow(getMain));
  ipcMain.on('control:ue', (_e, descriptor: unknown) => {
    if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)) return;
    let size = 0;
    try { size = JSON.stringify(descriptor).length; } catch { return; }
    if (size > 16_384) return;
    const main = getMain();
    if (main && !main.isDestroyed()) main.webContents.send('control:ue', descriptor);
  });
}
