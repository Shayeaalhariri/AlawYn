import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

const SW_RELOAD_GUARD_KEY = 'alawayn_sw_reloaded_v1';

function isDebugModeEnabled(): boolean {
  try {
    if (window.location.search.includes('debug=1')) return true;
    return window.localStorage.getItem('alawayn_debug') === '1';
  } catch {
    return false;
  }
}

function logSwDebug(message: string, detail?: unknown): void {
  if (!isDebugModeEnabled()) return;
  console.warn(`[SW] ${message}`, detail ?? '');
}

// Mount React immediately so Service Worker or WebView restrictions can never block startup
createRoot(document.getElementById('root')!).render(<App />);

// Defensively register & update Service Worker without losing local IndexedDB data
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      try {
        if (window.sessionStorage.getItem(SW_RELOAD_GUARD_KEY) === '1') {
          logSwDebug('controllerchange skipped (already reloaded once this session)');
          return;
        }
        window.sessionStorage.setItem(SW_RELOAD_GUARD_KEY, '1');
      } catch {
        // Storage restricted (e.g. WhatsApp/Android WebView): do not auto-reload to avoid loops
        return;
      }
      refreshing = true;
      window.location.reload();
    });

    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        try {
          window.sessionStorage.removeItem(SW_RELOAD_GUARD_KEY);
        } catch {
          // ignore restricted storage
        }
        if (navigator.onLine) {
          registration.update().catch((err) => logSwDebug('initial update failed', err));
        }
        window.setInterval(() => {
          if (navigator.onLine) {
            registration.update().catch((err) => logSwDebug('periodic update failed', err));
          }
        }, 30 * 60 * 1000);
      },
      onNeedRefresh() {
        // Auto-update activates seamlessly via registerType: 'autoUpdate'
      },
      onRegisterError(err) {
        logSwDebug('registerSW error', err);
      },
    });
  } catch (err) {
    logSwDebug('Service Worker setup skipped', err);
  }
}
