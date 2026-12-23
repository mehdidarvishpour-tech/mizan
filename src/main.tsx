import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { initGlobalErrorCapture } from './utils/systemDiagnostics';

// Capture runtime errors and unhandled rejections for the Software Control Room
initGlobalErrorCapture();

// Register Service Worker for offline caching & installable PWA experience
registerSW({
  immediate: true,
});

createRoot(document.getElementById('root')!).render(<App />);
