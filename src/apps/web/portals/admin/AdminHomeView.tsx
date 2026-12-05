'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { branchModuleKeys, type BranchModuleKey } from '../../../../packages/contracts/enterprise-modules';
import { parseGlitchTipDsn } from '../../../../packages/observability/glitchtip';
import { isUmamiConfigured } from '../../../../packages/observability/umami';
import { apiRequest, rupees } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import { StatusPill } from '../../shared/StatusPill';
import type { AnalyticsOverview } from '../../shared/types';
import { ADMIN_DEFAULT_EMAIL, ADMIN_NAV } from './AdminNav';

interface PortalDirectoryEntry {
  title: string;
  href: string;
  cta: string;
  description: string;
  moduleKey?: BranchModuleKey;
}

const PORTAL_DIRECTORY: readonly PortalDirectoryEntry[] = [
  {
    title: 'Doctor',
    href: '/doctor',
    cta: 'Open Doctor',
    description: 'Consult queue, clinical SOAP drafts, signatures, addenda, and IPD clinical orders.',
  },
  {
    title: 'Medical Lab',
    href: '/lab',
    cta: 'Open Medical Lab',
    description: 'Sample accessioning, TAT tracking, result verification, and critical alert closure.',
    moduleKey: 'LAB',
  },
  {
    title: 'OPD Reception',
    href: '/reception',
    cta: 'Open OPD Reception',
    description: 'Patient registration, appointment booking, walk-in check-in, and token routing.',
  },
  {
    title: 'Patient Records',
    href: '/reception/patients',
    cta: 'Open Patient Records',
    description: 'Search the branch patient registry, review patient timelines, and support reception workflows.',
  },
  {
    title: 'Billing',
    href: '/reception/billing',
    cta: 'Open Billing',
    description: 'GST-aware OPD/IPD invoices, UPI collection, payment allocation, and Tally export.',
  },
  {
    title: 'IPD Desk',
    href: '/reception/ipd',
    cta: 'Open IPD Desk',
    description: 'Ward bed census, admissions, transfers, nursing MAR, ward stock, and TPA claims.',
    moduleKey: 'IPD',
  },
  {
    title: 'Medicine / Pharmacy',
    href: '/medical',
    cta: 'Open Medicine / Pharmacy',
    description: 'FEFO batch stock receipts, dispensing, return quarantine, and Schedule H1 register.',
    moduleKey: 'PHARMACY',
  },
];

export function AdminHomeView() {
  const { token, context, branchModules, moduleEnabled } = useClinicAuth();
  const [apiHealth, setApiHealth] = useState<'CHECKING' | 'OK' | 'UNREACHABLE'>('CHECKING');
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);

  useEffect(() => {
    if (!token) return;
    let active = true;
    apiRequest<{ status?: string }>('/health', '')
      .then(res => {
        if (active) setApiHealth(res.status === 'ok' ? 'OK' : 'UNREACHABLE');
      })
      .catch(() => {
        if (active) setApiHealth('UNREACHABLE');
      });
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    apiRequest<AnalyticsOverview>('/analytics/overview', token)
      .then(data => { if (active) setOverview(data); })
      .catch(() => { if (active) setOverview(null); });
    return () => { active = false; };
  }, [token]);

  const glitchtipReady = Boolean(parseGlitchTipDsn(process.env.NEXT_PUBLIC_GLITCHTIP_DSN));
  const umamiReady = isUmamiConfigured(
    process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL,
    process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID,
  );

  const moduleRows = branchModuleKeys.map(key => {
    const configured = branchModules.find(item => item.module_key === key);
    return {
      module_key: key,
      enabled: configured ? configured.enabled : moduleEnabled(key),
      config_version: configured?.config_version ?? 0,
    };
  });

  return (
    <PortalShell
      portal="admin"
      caption="ADMIN PORTAL"
      title="Command Hub"
      subtitle="Branch context, live module availability, observability readiness, and cross-portal directory"
      nav={ADMIN_NAV}
      defaultEmail={ADMIN_DEFAULT_EMAIL}
    >
      <section className="card">
        <div className="card-title">
          <h2>Owner’s branch snapshot</h2>
          <Link className="btn-link" href="/admin/overview">Open full department overview</Link>
        </div>
        <p className="muted">
          A branch scoped view of today’s clinic activity and the work that may need your attention.
        </p>
        {!overview ? (
          <p className="empty">Branch operations summary is unavailable right now.</p>
        ) : (
          <>
            <div className="stats">
              <div><strong>{overview.patients_waiting ?? 0}</strong><span>Patients waiting</span></div>
              <div><strong>{overview.active_admissions ?? 0}</strong><span>Active admissions</span></div>
              <div><strong>{overview.beds_available ?? 0}</strong><span>Beds available</span></div>
              <div><strong>{overview.open_critical_lab_alerts ?? 0}</strong><span>Open critical lab alerts</span></div>
            </div>
            <div className="stats">
              <div><strong>{overview.overdue_lab_orders ?? 0}</strong><span>Overdue lab orders</span></div>
              <div><strong>{overview.active_staff ?? 0}</strong><span>Active staff</span></div>
              <div><strong>{rupees(overview.outstanding_paise ?? Math.max(0, overview.billed_paise - overview.collected_paise))}</strong><span>Outstanding receivables</span></div>
              <div><strong>{rupees(overview.collected_paise)}</strong><span>Collected to date</span></div>
            </div>
            <div className="forms-grid">
              <Link className="btn-link" href="/reception/queue">Review OPD queue</Link>
              <Link className="btn-link" href="/lab/alerts">Review critical lab alerts</Link>
              <Link className="btn-link" href="/lab/orders">Review lab turnaround</Link>
              <Link className="btn-link" href="/reception/ipd">Review beds and admissions</Link>
              <Link className="btn-link" href="/reception/billing">Review billing and collections</Link>
            </div>
            <p className="muted">
              Admins can open each department workspace to help with its operations. Clinical entries and professional verification remain attributable to the responsible clinician.
            </p>
          </>
        )}
      </section>

      <div className="forms-grid">
        <section className="card">
          <div className="card-title">
            <h2>Branch context</h2>
            <span className="pill">{context?.branch_code ?? '—'}</span>
          </div>
          <p className="muted">Active tenant, branch, and authenticated session role.</p>
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <th>Clinic</th>
                  <td>{context?.clinic ?? '—'}</td>
                </tr>
                <tr>
                  <th>Branch</th>
                  <td>
                    {context?.branch ?? '—'} ({context?.branch_code ?? '—'})
                  </td>
                </tr>
                <tr>
                  <th>Role</th>
                  <td>
                    <span className="pill">{context?.role ?? '—'}</span>
                  </td>
                </tr>
                <tr>
                  <th>User ID</th>
                  <td className="reference">{context?.user_id ?? '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-title">
            <h2>Live module availability</h2>
            <Link className="btn-link" href="/admin/modules">
              Configure modules
            </Link>
          </div>
          <p className="muted">Current branch-level switches governing optional clinical departments.</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Module</th>
                  <th>Status</th>
                  <th>Version</th>
                </tr>
              </thead>
              <tbody>
                {moduleRows.map(mod => (
                  <tr key={mod.module_key}>
                    <td>
                      <strong>{mod.module_key}</strong>
                    </td>
                    <td>
                      <StatusPill value={mod.enabled ? 'ENABLED' : 'DISABLED'} />
                    </td>
                    <td className="reference">v{mod.config_version}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="card bookings">
        <div className="card-title">
          <h2>Platform &amp; observability readiness</h2>
          <StatusPill value={apiHealth} />
        </div>
        <p className="muted">
          Live API probe, PHI-scrubbed GlitchTip error tracking, and query-stripped Umami analytics status.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Capability</th>
                <th>Status</th>
                <th>Boundary</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>API &amp; PostgreSQL Health</td>
                <td>
                  <StatusPill value={apiHealth} />
                </td>
                <td className="muted">GET /health (SELECT 1 readiness probe for Coolify)</td>
              </tr>
              <tr>
                <td>GlitchTip Web Telemetry</td>
                <td>
                  <StatusPill value={glitchtipReady ? 'CONFIGURED' : 'LOCAL_ONLY'} label={glitchtipReady ? 'CONFIGURED' : 'LOCAL ONLY'} />
                </td>
                <td className="muted">Redacts emails, phones, ABHA, tokens, UUIDs &amp; query strings</td>
              </tr>
              <tr>
                <td>Umami Route Analytics</td>
                <td>
                  <StatusPill value={umamiReady ? 'CONFIGURED' : 'LOCAL_ONLY'} label={umamiReady ? 'CONFIGURED' : 'LOCAL ONLY'} />
                </td>
                <td className="muted">Cookieless, auto-track off, strips query params &amp; UUIDs</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="bookings">
        <h2>Cross-portal directory</h2>
        <div className="forms-grid">
          {PORTAL_DIRECTORY.map(entry => {
            const enabled = entry.moduleKey ? moduleEnabled(entry.moduleKey) : true;
            return (
              <article key={entry.href} className="card">
                <div className="card-title">
                  <h2>{entry.title}</h2>
                  {entry.moduleKey && (
                    <StatusPill
                      value={enabled ? 'ENABLED' : 'DISABLED'}
                      label={`${entry.moduleKey} · ${enabled ? 'ENABLED' : 'DISABLED'}`}
                    />
                  )}
                </div>
                <p className="muted">{entry.description}</p>
                <Link className="btn-link" href={entry.href}>
                  {entry.cta}
                </Link>
              </article>
            );
          })}
        </div>
      </section>
    </PortalShell>
  );
}
