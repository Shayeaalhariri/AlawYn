import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Automatically update Service Worker without losing local IndexedDB data
registerSW({
  immediate: true,
  onNeedRefresh() {
    // Auto-update activates seamlessly via registerType: 'autoUpdate'
  },
});

createRoot(document.getElementById('root')!).render(<App />);
