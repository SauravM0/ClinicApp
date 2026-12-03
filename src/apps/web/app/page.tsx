'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useClinicAuth } from '../shared/auth';
import { LoginScreen } from '../shared/LoginScreen';
import { landingRouteForRole } from '../shared/role-routes';

export default function HomePage() {
  const router = useRouter();
  const { token, context, ready } = useClinicAuth();

  useEffect(() => {
    if (ready && token && context) {
      router.replace(landingRouteForRole(context.role));
    }
  }, [ready, token, context, router]);

  if (!ready || (token && context)) {
    return (
      <main className="workspace">
        <p className="muted">Opening your role workspace…</p>
      </main>
    );
  }

  return <LoginScreen onSignedIn={ctx => router.replace(landingRouteForRole(ctx.role))} />;
}
