// Must stay the first import: fills in crypto.randomUUID before any module uses it.
import './lib/polyfills';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { ErrorBoundary } from './components/ErrorBoundary';
import App from './App';
import { AssistantPage } from './pages/AssistantPage';
import { initApiBase } from './lib/api';
import { onPhone } from './lib/phone';
import { initAnalytics } from './lib/analytics';
import { installConsoleCapture } from './lib/errorReport';
import './index.css';

installConsoleCapture();
const bootStartedAt = performance.now();

function applyTheme() {
  try {
    const raw = localStorage.getItem('openjarvis-settings');
    const settings = raw ? JSON.parse(raw) : {};
    const theme = settings.theme || 'system';
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
      document.documentElement.classList.remove('light');
    } else if (theme === 'light') {
      document.documentElement.classList.add('light');
      document.documentElement.classList.remove('dark');
    }
  } catch { /* use system default */ }
}

applyTheme();

// Fetch the API base URL from the Tauri backend before rendering.
// This ensures DOCKTRON_PORT is defined in one place (the Rust backend).
// In non-Tauri environments this is a no-op.
const renderApp = () => {
  // Kick off analytics init in the background — it's never awaited so
  // a slow/failed identity fetch never delays UI render.
  void initAnalytics();

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <BrowserRouter>
          {/* The Android app is the Docktron HUD only: no desktop setup, dashboard or updater. */}
          {onPhone() ? <AssistantPage /> : <App />}
        </BrowserRouter>
      </ErrorBoundary>
    </StrictMode>,
  );
  // Cold-start estimate for the self-test: JS start to first painted frame.
  requestAnimationFrame(() => {
    try { localStorage.setItem('docktron.coldStartMs', String(Math.round(performance.now() - bootStartedAt))); } catch { /* ignore */ }
  });
};
// v0.6.0 speed: on the phone, paint Chat first and fetch the API base in the
// background; desktop still waits so its first requests use the right base.
if (onPhone()) {
  renderApp();
  void initApiBase();
} else {
  void initApiBase().finally(renderApp);
}
