import React from 'react';
import { reportCrash } from '../services/errorReporting';

/* Shared error boundary.
   variant="screen" (default): full-screen fallback for the app root / room.
   variant="panel": compact fallback so one panel crash does not kill the app;
   "Try again" remounts the panel without reloading.
   Every catch is reported to POST /api/error-reports (deduped + capped in
   errorReporting.js) so frequent "Something went wrong" screens leave a
   server-side record with the real error + component stack. */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('Duet render error:', error, info);
    reportCrash(error, info, { scope: this.props.scope || 'app' });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const detail = String(error?.message || error || '').slice(0, 160);
    const label = this.props.label || 'This part of Duet';

    if (this.props.variant === 'panel') {
      return (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-3 px-5 py-8 text-center"
        >
          <p className="font-display text-lg font-bold">{label} hit a snag</p>
          <p className="max-w-sm text-sm text-zinc-400">
            The rest of Duet is still working. We have noted the error.
          </p>
          {detail && <p className="max-w-sm break-words text-xs text-zinc-500">{detail}</p>}
          <div className="flex gap-2">
            <button type="button" data-tone="primary" onClick={() => this.setState({ error: null })}>
              Try again
            </button>
            <button type="button" onClick={() => window.location.reload()}>Reload</button>
          </div>
        </div>
      );
    }

    return (
      <div className="duet-system-screen flex min-h-screen flex-col items-center justify-center gap-4 px-5 text-center">
        <h1 className="font-display text-2xl font-bold">Something went wrong</h1>
        <p className="max-w-sm text-sm text-zinc-400">
          Duet hit an unexpected error and we have noted it. Your room may still
          be active — reloading will take you back to the start.
        </p>
        {detail && <p className="max-w-sm break-words text-xs text-zinc-500">{detail}</p>}
        <div className="flex gap-2">
          <button type="button" data-tone="primary" onClick={() => window.location.reload()}>
            Reload
          </button>
          <button type="button" onClick={() => window.location.assign('/studio')}>
            Go home
          </button>
        </div>
      </div>
    );
  }
}
