import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { initGlobalErrorCapture } from './utils/systemDiagnostics';

// Capture runtime errors and unhandled rejections for the Software Control Room
initGlobalErrorCapture();

// Register Service Worker only in production; clear any stale SW in dev so cached HTML cannot call dev HMR hooks
if (import.meta.env.PROD) {
  registerSW({
    immediate: true,
  });
} else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => {
      for (const reg of registrations) {
        void reg.unregister();
      }
    })
    .catch(() => {
      // ignore cleanup failures
    });
}

createRoot(document.getElementById('root')!).render(<App />);
