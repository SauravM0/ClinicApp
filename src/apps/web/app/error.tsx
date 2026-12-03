'use client';

import { useEffect } from 'react';
import { reportErrorToGlitchTip } from '../../../packages/observability/glitchtip';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    const dsn = process.env.NEXT_PUBLIC_GLITCHTIP_DSN;
    const route = typeof window !== 'undefined' ? window.location.pathname : '/';
    void reportErrorToGlitchTip(
      error,
      { service: 'clinic-web', platform: 'javascript', route },
      dsn,
    );
  }, [error]);

  return (
    <main className="workspace">
      <section className="card">
        <div className="card-title">
          <h2>Something went wrong</h2>
          <span className="pill">RECOVERY</span>
        </div>
        <p className="muted">An unexpected error interrupted this portal view. Your session was not cleared.</p>
        <button type="button" onClick={() => reset()}>
          Retry portal view
        </button>
      </section>
    </main>
  );
}
