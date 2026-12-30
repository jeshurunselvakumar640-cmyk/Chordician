import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import ErrorBoundary from './components/UI/ErrorBoundary.jsx';
import { isDesktopTauriRuntime } from './utils/apiClient.js';
import './index.css';

// Clean up any service worker in Vite dev or inside Tauri desktop WebView2 so native assets never stall
if ((import.meta.env.DEV || isDesktopTauriRuntime()) && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    registrations.forEach((reg) => {
      const scriptUrl = reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
      if (isDesktopTauriRuntime() || scriptUrl.includes('dev-sw.js') || scriptUrl.includes('sw.js')) {
        reg.unregister().catch(() => {});
      }
    });
  }).catch(() => {});
}

// Recover cleanly once if a lazy chunk fails due to a new deployment/build hash mismatch
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', () => {
    try {
      const key = 'chordician_chunk_reload_at';
      const last = Number(sessionStorage.getItem(key) || '0');
      if (Date.now() - last > 10000) {
        sessionStorage.setItem(key, String(Date.now()));
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary
      title="Chordician failed to load"
      message="A cached asset or runtime issue interrupted startup. Click Retry or reload the page."
    >
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
