import React from 'react';
import { CircleAlert, Radio } from 'lucide-react';
import './Errors.css';

export function ErrorNotice({ children, className = '' }) {
  return (
    <p role="alert" className={`duet-error-notice ${className}`}>
      <CircleAlert size={18} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

export function ErrorScreen({ title, children, details }) {
  return (
    <main className="duet-error-screen" aria-labelledby="duet-error-title">
      <div className="duet-error-content">
        <a className="duet-error-brand" href="/"><Radio aria-hidden="true" size={21} /> Duet</a>
        <h1 id="duet-error-title">{title}</h1>
        <p>{details}</p>
        {children}
      </div>
    </main>
  );
}
