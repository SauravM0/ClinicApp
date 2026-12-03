'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import { StatusPill } from '../../shared/StatusPill';
import type { CriticalAlert } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { LAB_DEFAULT_EMAIL, LAB_NAV } from './LabNav';

export function AlertsView() {
  const { token, context } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();
  const [alerts, setAlerts] = useState<CriticalAlert[]>([]);
  const [loading, setLoading] = useState(false);

  const loadAlerts = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const rows = await apiRequest<CriticalAlert[]>('/lab/critical-alerts', token);
      setAlerts(rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load critical alerts');
    } finally {
      setLoading(false);
    }
  }, [token, setError]);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  function handleAcknowledge(alertId: string) {
    void run(async () => {
      const keyScope = { action: 'ack', alertId };
      await apiRequest(`/lab/critical-alerts/${alertId}/ack`, token, {
        body: {},
        idempotencyKey: getKey(keyScope),
      });
      dropKey(keyScope);
      await loadAlerts();
      setNotice('Critical alert acknowledged.');
    });
  }

  const isDoctor = context?.role === 'doctor';

  return (
    <PortalShell
      portal="lab"
      caption="LAB PORTAL"
      title="Critical Alerts"
      subtitle="Monitor out-of-range critical lab alerts and track registered doctor acknowledgments."
      nav={LAB_NAV}
      defaultEmail={LAB_DEFAULT_EMAIL}
      error={error}
      notice={notice}
    >
      <section className="card">
        <div className="card-title">
          <h2>Critical value alerts</h2>
          <button
            type="button"
            className="secondary"
            disabled={loading || busy}
            onClick={() => void loadAlerts()}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        <p className="muted">
          Doctor acknowledgment is required to close critical alerts.
        </p>

        {alerts.length === 0 ? (
          <p className="empty">
            {loading ? 'Loading critical alerts…' : 'No critical alerts raised.'}
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Test</th>
                  <th>Raised</th>
                  <th>Status / Actions</th>
                </tr>
              </thead>
              <tbody>
                {alerts.map(alert => (
                  <tr key={alert.id}>
                    <td>{alert.patient_name}</td>
                    <td>{alert.test_name}</td>
                    <td>{new Date(alert.created_at).toLocaleString()}</td>
                    <td>
                      {alert.closed_at ? (
                        <StatusPill value="ACKNOWLEDGED" />
                      ) : (
                        <div>
                          <button
                            type="button"
                            disabled={busy || !isDoctor}
                            onClick={() => handleAcknowledge(alert.id)}
                          >
                            Acknowledge critical
                          </button>
                          {!isDoctor && (
                            <p className="muted">Doctor acknowledgment is required.</p>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </PortalShell>
  );
}
