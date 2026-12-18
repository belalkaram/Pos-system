import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/fonts';
import './styles/glass.css'; // glass design trial
import { DEMO_MODE, loadSeedData } from './seedData';
import { initKvBridge } from './utils/kvBridge';
import { installWebRuntime } from './services/web/runtime';
import { showAlert } from './store/toastStore';
import { reloadForChunkError } from './utils/chunkReload';

// Route any stray window.alert() through the styled frontend toast system
if (typeof window !== 'undefined') {
  window.alert = (message?: unknown) => {
    showAlert(message === undefined ? '' : String(message));
  };
}

// A page file that no longer exists (new deploy while this tab was open): reload once to get the new version.
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (e) => { e.preventDefault(); reloadForChunkError((e as any).payload ?? e); });
}

// Web app on the API server: must be installed before anything reads window.ipcRenderer.
const WEB = installWebRuntime();

// Electron only: make SQLite the source of truth for the localStorage-based modules BEFORE anything reads them.
// (Import existing localStorage once, hydrate from SQLite, then mirror every later write.)
const initPersistence = async () => {
  const ipc = (window as any).ipcRenderer;
  if (!ipc || WEB) return; // web: loaded after sign-in by WebSessionGate
  try {
    const h = await initKvBridge(ipc, window.localStorage, Storage.prototype);
    console.log(`✅ kv bridge ready (hydrated ${h.hydrated} keys, migrated ${h.migrated} from localStorage)`);
  } catch (e) {
    console.error('❌ kv bridge failed - modules keep using plain localStorage this session:', e);
  }
};

// تحميل البيانات التجريبية عند أول مرة يتم فيها تشغيل التطبيق
const initializeSeedData = () => {
  if (!DEMO_MODE || WEB) return; // never mix demo data into a real store // production: start with no demo data (enable with VITE_DEMO_DATA=true)
  const isDataLoaded = localStorage.getItem('seed_data_initialized');

  if (!isDataLoaded) {
    console.log('🚀 تحميل البيانات التجريبية لأول مرة...');
    loadSeedData();
    localStorage.setItem('seed_data_initialized', 'true');
    console.log('✅ تم تحميل البيانات التجريبية بنجاح');
  } else {
    console.log('ℹ️ البيانات التجريبية تم تحميلها مسبقاً');
  }
};

const start = async () => {
  await initPersistence();
  initializeSeedData();

  const rootElement = document.getElementById('root');
  if (!rootElement) {
    throw new Error("Could not find root element to mount to");
  }

  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
};

void start();
