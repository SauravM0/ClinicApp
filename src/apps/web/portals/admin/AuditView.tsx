'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { appendUniqueById, type ListPageMetadata } from '../../shared/list-pagination';
import { PaginationBar } from '../../shared/PaginationBar';
import { PortalShell } from '../../shared/PortalShell';
import type { Audit } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { ADMIN_DEFAULT_EMAIL, ADMIN_NAV } from './AdminNav';

export function AuditView() {
  const { token } = useClinicAuth();
  const { busy, error, notice, setNotice, run } = usePortalAction();
  const [events, setEvents] = useState<Audit[]>([]);
  const [page, setPage] = useState<ListPageMetadata>();

  const loadAudit = useCallback(
    async (offset: number, append: boolean, announce = false) => {
      if (!token) return;
      await run(async () => {
        let nextPage: ListPageMetadata | undefined;
        const rows = await apiRequest<Audit[]>(`/audit?limit=100&offset=${offset}`, token, {
          onPage: meta => {
            nextPage = meta;
          },
        });
        setItemsSafely(rows, append, nextPage);
        if (announce) setNotice('Activity log refreshed.');
      });
    },
    [run, setNotice, token],
  );

  function setItemsSafely(rows: Audit[], append: boolean, nextPage?: ListPageMetadata) {
    setEvents(prev => (append ? appendUniqueById(prev, rows) : rows));
    setPage(nextPage);
  }

  useEffect(() => {
    if (!token) return;
    void loadAudit(0, false);
  }, [token, loadAudit]);

  return (
    <PortalShell
      portal="admin"
      caption="ADMIN PORTAL"
      title="Activity Audit"
      subtitle="PHI-free branch audit log of clinical and administrative mutations"
      nav={ADMIN_NAV}
      error={error}
      notice={notice}
      defaultEmail={ADMIN_DEFAULT_EMAIL}
    >
      <section className="card">
        <div className="card-title">
          <h2>Branch activity events</h2>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void loadAudit(0, false, true)}
          >
            Refresh
          </button>
        </div>
        <p className="muted">
          Events log action codes, target entity UUIDs, and timestamps without storing patient names or clinical text.
        </p>

        {events.length === 0 && !busy ? (
          <p className="empty">No audit events recorded for this branch yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Occurred at</th>
                  <th>Action</th>
                  <th>Entity ID</th>
                  <th>Event ID</th>
                </tr>
              </thead>
              <tbody>
                {events.map(item => (
                  <tr key={item.id}>
                    <td>{new Date(item.occurred_at).toLocaleString()}</td>
                    <td>
                      <span className="pill">{item.action}</span>
                    </td>
                    <td className="reference">{item.entity_id}</td>
                    <td className="reference">{item.id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="bookings">
          <PaginationBar
            page={page}
            label="audit events"
            count={events.length}
            busy={busy}
            onLoadMore={() => {
              if (page?.nextOffset !== null && page?.nextOffset !== undefined) {
                void loadAudit(page.nextOffset, true);
              }
            }}
          />
        </div>
      </section>
    </PortalShell>
  );
}
