// Which runtime are we in? Electron (preload exposes ipcRenderer), the web app on the API server, or the
// legacy insecure browser demo (only when explicitly enabled with VITE_AUTH_DEMO=true).
import { createWebBridge, type WebBridge } from './webBridge';

let web: WebBridge | null = null;

export function isWebRuntime(): boolean {
  return !!web;
}

/** Call once, before anything reads `window.ipcRenderer`. */
export function installWebRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as any;
  if (w.ipcRenderer) return false; // Electron
  if (location.protocol === 'file:') return false; // packaged app without bridge: stays blocked
  if ((import.meta as any).env?.VITE_AUTH_DEMO === 'true') return false; // explicit offline demo
  web = createWebBridge();
  w.ipcRenderer = web;
  return true;
}
