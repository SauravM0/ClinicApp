'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import type { BranchModuleKey } from '../../../packages/contracts/enterprise-modules';
import { useClinicAuth } from './auth';
import { LoginScreen } from './LoginScreen';
import type { PortalId } from './role-routes';

export interface PortalNavItem {
  href: string;
  label: string;
  module?: BranchModuleKey;
}

interface PortalShellProps {
  portal: PortalId;
  caption: string;
  title: string;
  subtitle: string;
  nav: PortalNavItem[];
  error?: string;
  notice?: string;
  defaultEmail?: string;
  children: ReactNode;
}

export function PortalShell({
  portal,
  caption,
  title,
  subtitle,
  nav,
  error,
  notice,
  defaultEmail,
  children,
}: PortalShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { token, context, ready, busy, logout, moduleEnabled } = useClinicAuth();

  if (!ready) {
    return (
      <main id="main-workspace" className="workspace">
        <p className="muted">Loading clinic workspace…</p>
      </main>
    );
  }

  if (!token || !context) {
    return <LoginScreen defaultEmail={defaultEmail} />;
  }

  const visibleNav = nav.filter(item => !item.module || moduleEnabled(item.module));

  async function handleLogout() {
    await logout();
    router.push('/');
  }

  return (
    <div className="app-shell">
      <a href="#main-workspace" className="skip-link">
        Skip to workspace
      </a>
      <aside>
        <div className="brand">
          <span className="brand-mark">+</span> clinic
        </div>
        <p className="nav-caption">{caption}</p>
        {visibleNav.map(item => {
          const active = pathname === item.href;
          return (
            <Link key={item.href} href={item.href} className={active ? 'nav active' : 'nav'}>
              {item.label}
            </Link>
          );
        })}
        {context.role === 'admin' && portal !== 'admin' && (
          <Link href="/admin" className="nav">
            Admin hub
          </Link>
        )}
        <div className="aside-foot">
          <strong>{context.clinic}</strong>
          <span>{context.branch}</span>
          <button type="button" className="secondary" onClick={() => void handleLogout()} disabled={busy}>
            Sign out / switch branch
          </button>
        </div>
      </aside>
      <main id="main-workspace" className="workspace">
        <header>
          <div>
            <p className="eyebrow">
              {context.branch_code} · {context.role}
            </p>
            <h1>{title}</h1>
            <p className="muted">{subtitle}</p>
          </div>
          <span className="demo-tag">SYNTHETIC DEMO</span>
        </header>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
        {children}
        <footer>Local foundation prototype · ABHA verification and ABDM exchange are not connected.</footer>
      </main>
    </div>
  );
}
