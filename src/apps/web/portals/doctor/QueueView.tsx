'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { appendUniqueById, type ListPageMetadata } from '../../shared/list-pagination';
import { PaginationBar } from '../../shared/PaginationBar';
import { PortalShell } from '../../shared/PortalShell';
import { StatusPill } from '../../shared/StatusPill';
import type { Visit } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { DOCTOR_DEFAULT_EMAIL, DOCTOR_NAV } from './DoctorNav';

type VisitTargetState = 'WAITING_DOCTOR' | 'IN_CONSULT' | 'COMPLETED' | 'NO_SHOW';

function QueueContent({
  action,
}: {
  action: ReturnType<typeof usePortalAction>;
}) {
  const { token } = useClinicAuth();
  const { setError } = action;
  const [visits, setVisits] = useState<Visit[]>([]);
  const [page, setPage] = useState<ListPageMetadata | null>(null);
  const [loading, setLoading] = useState(false);

  const loadVisits = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      let pageMeta: ListPageMetadata | null = null;
      const rows = await apiRequest<Visit[]>('/visits?limit=100&offset=0', token, {
        onPage: meta => {
          pageMeta = meta;
        },
      });
      setVisits(rows);
      setPage(pageMeta);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load OPD queue');
    } finally {
      setLoading(false);
    }
  }, [token, setError]);

  useEffect(() => {
    void loadVisits();
  }, [loadVisits]);

  async function loadMore() {
    if (!token || !page || page.nextOffset === null) return;
    setLoading(true);
    try {
      let pageMeta: ListPageMetadata | null = null;
      const nextRows = await apiRequest<Visit[]>(`/visits?limit=100&offset=${page.nextOffset}`, token, {
        onPage: meta => {
          pageMeta = meta;
        },
      });
      setVisits(prev => appendUniqueById(prev, nextRows));
      setPage(pageMeta);
    } catch (err) {
      action.setError(err instanceof Error ? err.message : 'Unable to load more visits');
    } finally {
      setLoading(false);
    }
  }

  function transitionVisit(visit: Visit, targetState: VisitTargetState) {
    const body = { expected_version: visit.version, target_state: targetState };
    const idemScope = { op: 'visit-transition', visitId: visit.id, ...body };
    void action.run(async () => {
      await apiRequest(`/visits/${visit.id}/transitions`, token, {
        body,
        idempotencyKey: action.getKey(idemScope),
      });
      action.dropKey(idemScope);
      action.setNotice(`Visit #${visit.token_no} moved to ${targetState}.`);
      await loadVisits();
    });
  }

  const activeCount = visits.filter(v => v.state !== 'COMPLETED' && v.state !== 'NO_SHOW').length;
  const waitingCount = visits.filter(v => v.state === 'WAITING_DOCTOR').length;
  const inConsultCount = visits.filter(v => v.state === 'IN_CONSULT').length;
  const busy = action.busy || loading;

  return (
    <>
      <div className="stats">
        <div>
          <strong>{activeCount}</strong>
          <span>Active visits</span>
        </div>
        <div>
          <strong>{waitingCount}</strong>
          <span>Waiting for doctor</span>
        </div>
        <div>
          <strong>{inConsultCount}</strong>
          <span>In consult</span>
        </div>
      </div>

      <section className="card">
        <div className="card-title">
          <h2>Today&apos;s OPD queue</h2>
          <button type="button" className="secondary" disabled={busy} onClick={() => void loadVisits()}>
            Refresh
          </button>
        </div>
        <p className="muted">Track checked-in patients, start consultations, and open clinical notes.</p>

        {visits.length === 0 ? (
          <p className="empty">{loading ? 'Loading visits…' : 'No visits found for this branch.'}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Token</th>
                  <th>Patient</th>
                  <th>Doctor</th>
                  <th>Date</th>
                  <th>State</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visits.map(v => (
                  <tr key={v.id}>
                    <td>
                      <strong>#{v.token_no}</strong>
                    </td>
                    <td>
                      <div>{v.patient_name}</div>
                      <span className="reference">{v.uhid}</span>
                    </td>
                    <td>{v.doctor_name ?? 'Unassigned'}</td>
                    <td>{v.service_date}</td>
                    <td>
                      <StatusPill value={v.state} />
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                        {v.state === 'CHECKED_IN' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => transitionVisit(v, 'WAITING_DOCTOR')}
                          >
                            Send to doctor
                          </button>
                        )}
                        {v.state === 'WAITING_DOCTOR' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => transitionVisit(v, 'IN_CONSULT')}
                          >
                            Start consult
                          </button>
                        )}
                        <Link href={`/doctor/consult?visitId=${v.id}`} className="btn-link">
                          Open
                        </Link>
                        {v.state === 'IN_CONSULT' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => transitionVisit(v, 'COMPLETED')}
                          >
                            Complete
                          </button>
                        )}
                        {v.state !== 'COMPLETED' && v.state !== 'NO_SHOW' && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => transitionVisit(v, 'NO_SHOW')}
                          >
                            No show
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="bookings">
          <PaginationBar
            page={page ?? undefined}
            label="visits"
            count={visits.length}
            busy={busy}
            onLoadMore={() => void loadMore()}
          />
        </div>
      </section>
    </>
  );
}

export function QueueView() {
  const action = usePortalAction();

  return (
    <PortalShell
      portal="doctor"
      caption="Doctor portal"
      title="OPD Queue"
      subtitle="Review branch visits, start consultations, and transition visit status."
      nav={DOCTOR_NAV}
      defaultEmail={DOCTOR_DEFAULT_EMAIL}
      error={action.error}
      notice={action.notice}
    >
      <QueueContent action={action} />
    </PortalShell>
  );
}
