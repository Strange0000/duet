import { ErrorScreen } from './components/Errors';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';

/* N-08: ErrorBoundary — a render exception shows a friendly screen with a
   Reload button instead of a white screen. */
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('Duet render error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <ErrorScreen title="Something went wrong" details="Reload Duet to try again. Your listening room may still be active.">
          <div className="duet-recovery-actions">
            <button type="button" data-primary className="duet-recovery-button" onClick={() => window.location.reload()}>
              Reload
            </button>
            <a className="duet-recovery-button" href="/">Back to home</a>
          </div>
        </ErrorScreen>
      );
    }
    return this.props.children;
  }
}
// Self-hosted fonts (F-15): no Google Fonts request at runtime.
// Manrope (body) 400–700, Bricolage Grotesque (display) 500–800.
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/bricolage-grotesque/500.css';
import '@fontsource/bricolage-grotesque/600.css';
import '@fontsource/bricolage-grotesque/700.css';
import '@fontsource/bricolage-grotesque/800.css';
import './index.css';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
