'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiRequest, rupees } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import type { AnalyticsOverview } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { ADMIN_DEFAULT_EMAIL, ADMIN_NAV } from './AdminNav';

export function OverviewView() {
  const { token, context } = useClinicAuth();
  const { busy, error, notice, setNotice, run } = usePortalAction();
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);

  const loadOverview = useCallback(
    async (announce = false) => {
      if (!token) return;
      await run(async () => {
        const data = await apiRequest<AnalyticsOverview>('/analytics/overview', token);
        setOverview(data);
        if (announce) setNotice('Department overview refreshed.');
      });
    },
    [run, setNotice, token],
  );

  useEffect(() => {
    if (!token) return;
    void loadOverview();
  }, [token, loadOverview]);

  return (
    <PortalShell
      portal="admin"
      caption="ADMIN PORTAL"
      title="Department Overview"
      subtitle="Live branch patient, visit, lab, and billing summary"
      nav={ADMIN_NAV}
      error={error}
      notice={notice}
      defaultEmail={ADMIN_DEFAULT_EMAIL}
    >
      <section className="card">
        <div className="card-title">
          <h2>Branch operational KPIs · {context?.branch ?? 'Branch'}</h2>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void loadOverview(true)}
          >
            Refresh
          </button>
        </div>
        <p className="muted">
          Daily activity counters reflect Asia/Kolkata (IST) service dates scoped to the active branch.
        </p>

        {!overview ? (
          <p className="empty">{busy ? 'Loading department overview…' : 'Overview unavailable.'}</p>
        ) : (
          <>
            <div className="stats">
              <div>
                <strong>{overview.patients}</strong>
                <span>Registered patients</span>
              </div>
              <div>
                <strong>{overview.visits_today}</strong>
                <span>Visits today</span>
              </div>
              <div>
                <strong>{overview.appointments_today}</strong>
                <span>Booked appointments today</span>
              </div>
              <div>
                <strong>{overview.lab_orders_today}</strong>
                <span>Lab orders today</span>
              </div>
            </div>

            <h2>Today’s operations</h2>
            <div className="stats">
              <div>
                <strong>{overview.patients_waiting ?? 0}</strong>
                <span>Patients waiting</span>
              </div>
              <div>
                <strong>{overview.patients_in_consult ?? 0}</strong>
                <span>In consultation</span>
              </div>
              <div>
                <strong>{overview.active_admissions ?? 0}</strong>
                <span>Active admissions</span>
              </div>
              <div>
                <strong>{overview.beds_available ?? 0}</strong>
                <span>Beds available</span>
              </div>
            </div>

            <h2>Needs attention</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Area</th>
                    <th>Current count</th>
                    <th>Open workspace</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>Critical lab alerts</strong></td>
                    <td>{overview.open_critical_lab_alerts ?? 0} open</td>
                    <td><Link href="/lab/alerts">Review lab alerts</Link></td>
                  </tr>
                  <tr>
                    <td><strong>Overdue lab orders</strong></td>
                    <td>{overview.overdue_lab_orders ?? 0} past target time</td>
                    <td><Link href="/lab/orders">Open lab orders</Link></td>
                  </tr>
                  <tr>
                    <td><strong>Beds in cleaning or maintenance</strong></td>
                    <td>{overview.beds_unavailable ?? 0}</td>
                    <td><Link href="/reception/ipd">Open IPD desk</Link></td>
                  </tr>
                  <tr>
                    <td><strong>Inactive staff accounts</strong></td>
                    <td>{overview.inactive_staff ?? 0}</td>
                    <td><Link href="/admin/clinic">Manage staff</Link></td>
                  </tr>
                  <tr>
                    <td><strong>Waiting OPD patients</strong></td>
                    <td>{overview.patients_waiting ?? 0}</td>
                    <td><Link href="/reception/queue">Open patient queue</Link></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="muted">
              Counts are branch scoped. Clinical records and professional sign-offs remain attributed to the treating or verifying clinician.
            </p>

            <h2>Staff coverage</h2>
            <div className="stats">
              <div>
                <strong>{overview.active_staff ?? 0}</strong>
                <span>Active staff accounts</span>
              </div>
              <div>
                <strong>{overview.inactive_staff ?? 0}</strong>
                <span>Inactive staff accounts</span>
              </div>
            </div>

            <h2>Revenue &amp; billing totals</h2>
            <div className="stats">
              <div>
                <strong>{overview.invoices}</strong>
                <span>Active invoices</span>
              </div>
              <div>
                <strong>{rupees(overview.billed_paise)}</strong>
                <span>Billed total</span>
              </div>
              <div>
                <strong>{rupees(overview.collected_paise)}</strong>
                <span>Collected total</span>
              </div>
              <div>
                <strong>{rupees(overview.outstanding_paise ?? Math.max(0, overview.billed_paise - overview.collected_paise))}</strong>
                <span>Outstanding receivables</span>
              </div>
            </div>

            {overview.revenue_by_type && overview.revenue_by_type.length > 0 && (
              <div style={{ marginTop: '1.2rem' }}>
                <h3>Department billing breakdown</h3>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Department</th>
                        <th>Invoices</th>
                        <th>Billed</th>
                        <th>Collected</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.revenue_by_type.map(row => (
                        <tr key={row.invoice_type}>
                          <td><strong>{row.invoice_type}</strong></td>
                          <td>{row.count}</td>
                          <td>{rupees(row.billed_paise)}</td>
                          <td>{rupees(row.collected_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {overview.payments_by_method && overview.payments_by_method.length > 0 && (
              <div style={{ marginTop: '1.2rem' }}>
                <h3>Collections by payment method</h3>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Method</th>
                        <th>Captured amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.payments_by_method.map(row => (
                        <tr key={row.method}>
                          <td><span className="pill">{row.method}</span></td>
                          <td>{rupees(row.total_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </PortalShell>
  );
}
