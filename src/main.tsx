import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Automatically update Service Worker without losing local IndexedDB data
registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    setInterval(() => {
      if (navigator.onLine) {
        registration.update().catch(() => {});
      }
    }, 30 * 60 * 1000);
  },
  onNeedRefresh() {
    // Auto-update activates seamlessly via registerType: 'autoUpdate'
  },
});

createRoot(document.getElementById('root')!).render(<App />);
