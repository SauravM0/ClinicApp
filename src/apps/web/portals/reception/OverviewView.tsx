'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import type { AnalyticsOverview, IpdBed, Visit } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { RECEPTION_DEFAULT_EMAIL, RECEPTION_NAV } from './ReceptionNav';

interface OverviewSnapshot {
  patients: number;
  appointments: number;
  activeVisits: number;
  waitingDoctor: number;
  inConsult: number;
  completedVisits: number;
  availableBeds: number;
}

export function OverviewView() {
  const { token, moduleEnabled } = useClinicAuth();
  const { error, notice, setError } = usePortalAction();
  const [snapshot, setSnapshot] = useState<OverviewSnapshot | null>(null);
  const ipdEnabled = moduleEnabled('IPD');

  const loadOverview = useCallback(async () => {
    if (!token) return;
    try {
      const [overview, visits, beds] = await Promise.all([
        apiRequest<AnalyticsOverview>('/analytics/overview', token),
        apiRequest<Visit[]>('/visits?limit=200&offset=0', token),
        ipdEnabled ? apiRequest<IpdBed[]>('/ipd/beds', token).catch(() => [] as IpdBed[]) : Promise.resolve([] as IpdBed[]),
      ]);
      const activeVisits = visits.filter(v => v.state !== 'COMPLETED' && v.state !== 'NO_SHOW').length;
      const waitingDoctor = visits.filter(v => v.state === 'WAITING_DOCTOR').length;
      const inConsult = visits.filter(v => v.state === 'IN_CONSULT').length;
      const completedVisits = visits.filter(v => v.state === 'COMPLETED').length;
      const availableBeds = beds.filter(b => b.status === 'AVAILABLE').length;
      setSnapshot({
        patients: overview.patients,
        appointments: overview.appointments_today,
        activeVisits,
        waitingDoctor,
        inConsult,
        completedVisits,
        availableBeds,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load reception overview');
    }
  }, [token, ipdEnabled, setError]);

  useEffect(() => {
    void loadOverview();
    const timer = window.setInterval(() => {
      void loadOverview();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadOverview]);

  return (
    <PortalShell
      portal="reception"
      caption="RECEPTION & DESK"
      title="Front desk overview"
      subtitle="Today's OPD intake, appointments, billing, and bed availability snapshot."
      nav={RECEPTION_NAV}
      defaultEmail={RECEPTION_DEFAULT_EMAIL}
      error={error}
      notice={notice}
    >
      <section className="stats" aria-label="Reception snapshot">
        <div>
          <strong>{snapshot ? snapshot.patients : '—'}</strong>
          <span>Patients registered</span>
        </div>
        <div>
          <strong>{snapshot ? snapshot.appointments : '—'}</strong>
          <span>Appointments today</span>
        </div>
        <div>
          <strong>{snapshot ? snapshot.activeVisits : '—'}</strong>
          <span>Active OPD visits</span>
        </div>
        <div>
          <strong>{snapshot ? snapshot.waitingDoctor : '—'}</strong>
          <span>Waiting for doctor</span>
        </div>
        <div>
          <strong>{snapshot ? snapshot.inConsult : '—'}</strong>
          <span>In consultation</span>
        </div>
        <div>
          <strong>{snapshot ? snapshot.completedVisits : '—'}</strong>
          <span>Completed today</span>
        </div>
        {ipdEnabled && (
          <div>
            <strong>{snapshot ? snapshot.availableBeds : '—'}</strong>
            <span>Available beds</span>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-title">
          <h2>Quick desk workflows</h2>
          <button type="button" className="secondary" onClick={() => void loadOverview()}>
            Refresh live state
          </button>
        </div>
        <p className="muted">Jump directly to registration, scheduling, queue control, billing, or ward desk.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
          <Link href="/reception/patients" className="btn-link">
            Patients
          </Link>
          <Link href="/reception/appointments" className="btn-link">
            Appointments
          </Link>
          <Link href="/reception/queue" className="btn-link">
            OPD Queue
          </Link>
          <Link href="/reception/billing" className="btn-link">
            Billing &amp; Claims
          </Link>
          {ipdEnabled && (
            <Link href="/reception/ipd" className="btn-link">
              IPD Desk
            </Link>
          )}
        </div>
      </section>
    </PortalShell>
  );
}
