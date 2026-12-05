'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useClinicAuth } from './auth';
import type { Context } from './types';

interface LoginScreenProps {
  onSignedIn?: (context: Context) => void;
  defaultEmail?: string;
  heading?: string;
}

const DEMO_ROLES: { label: string; email: string }[] = [
  { label: 'Reception', email: 'reception@alpha.test' },
  { label: 'Doctor', email: 'doctor@alpha.test' },
  { label: 'Lab Tech', email: 'lab@alpha.test' },
  { label: 'Pharmacist', email: 'pharmacist@alpha.test' },
  { label: 'Billing', email: 'billing@alpha.test' },
  { label: 'Nurse', email: 'nurse@alpha.test' },
  { label: 'Admin', email: 'admin@alpha.test' },
];

export function LoginScreen({
  onSignedIn,
  defaultEmail = 'reception@alpha.test',
  heading = 'Welcome to your workspace',
}: LoginScreenProps) {
  const { login, busy, error } = useClinicAuth();
  const [email, setEmail] = useState(defaultEmail);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const submittedEmail = String(data.get('email') ?? email);
    const password = String(data.get('password') ?? '');
    const branchCode = String(data.get('branchCode') ?? '');
    void login(submittedEmail, password, branchCode)
      .then(ctx => {
        onSignedIn?.(ctx);
      })
      .catch(() => undefined);
  }

  return (
    <main className="login-shell">
      <section className="intro">
        <div className="brand">
          <span className="brand-mark">+</span> clinic<span className="brand-suffix">workspace</span>
        </div>
        <p className="eyebrow">CARE STARTS WITH CONNECTION</p>
        <h1>
          A calmer start
          <br />
          to every visit.
        </h1>
        <p className="intro-copy">
          Role-separated clinic portals for reception, doctors, lab technicians, pharmacy, and branch administration.
        </p>
        <div className="intro-note">
          <strong>Built around your clinic</strong>
          <span>Branch-scoped access · Clear patient identities · Traceable actions</span>
        </div>
      </section>
      <section className="signin">
        <div className="demo-tag">LOCAL DEMO · SYNTHETIC DATA ONLY</div>
        <h2>{heading}</h2>
        <p className="muted">Sign in with your clinic account and branch.</p>
        <form onSubmit={handleSubmit}>
          <label>
            Email
            <input
              name="email"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              autoComplete="username"
              required
            />
          </label>
          <label>
            Password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <label>
            Branch code
            <input name="branchCode" defaultValue="A1" required maxLength={20} />
          </label>
          <button disabled={busy} type="submit">
            {busy ? 'Signing in…' : 'Open workspace'}
          </button>
        </form>
        <div className="role-chips" aria-label="Synthetic demo role quick-select">
          {DEMO_ROLES.map(role => (
            <button
              key={role.email}
              type="button"
              className="role-chip"
              disabled={busy}
              onClick={() => setEmail(role.email)}
            >
              {role.label}
            </button>
          ))}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <p className="setup-note">
          Demo accounts and the generated local password are described in the project README. Do not enter real patient
          information.
        </p>
        <div style={{ marginTop: '0.75rem' }}>
          <Link href="/patient" className="btn-link">
            Patient Portal (OTP Login)
          </Link>
        </div>
      </section>
    </main>
  );
}
