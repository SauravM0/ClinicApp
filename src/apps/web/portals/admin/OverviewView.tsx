'use client';

import { useCallback, useEffect, useState } from 'react';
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
            </div>
          </>
        )}
      </section>
    </PortalShell>
  );
}
