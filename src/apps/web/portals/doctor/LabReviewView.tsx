'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest, downloadApiBlob } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { appendUniqueById, type ListPageMetadata } from '../../shared/list-pagination';
import { PaginationBar } from '../../shared/PaginationBar';
import { PortalShell } from '../../shared/PortalShell';
import { StatusPill } from '../../shared/StatusPill';
import type { CriticalAlert, LabOrder } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { DOCTOR_DEFAULT_EMAIL, DOCTOR_NAV } from './DoctorNav';

function formatResult(order: LabOrder): string {
  if (order.result_value !== null && order.result_text) {
    return `${order.result_value} (${order.result_text})`;
  }
  if (order.result_value !== null) return String(order.result_value);
  if (order.result_text) return order.result_text;
  return '-';
}

function LabReviewContent({
  action,
}: {
  action: ReturnType<typeof usePortalAction>;
}) {
  const { token, context, moduleEnabled } = useClinicAuth();
  const { setError, setNotice, run, getKey, dropKey } = action;
  const labEnabled = moduleEnabled('LAB');

  const [orders, setOrders] = useState<LabOrder[]>([]);
  const [page, setPage] = useState<ListPageMetadata | null>(null);
  const [alerts, setAlerts] = useState<CriticalAlert[]>([]);
  const [loading, setLoading] = useState(false);

  const loadLabData = useCallback(async () => {
    if (!token || !labEnabled) return;
    setLoading(true);
    try {
      let pageMeta: ListPageMetadata | null = null;
      const [orderList, alertList] = await Promise.all([
        apiRequest<LabOrder[]>('/lab/orders?limit=100&offset=0', token, {
          onPage: meta => {
            pageMeta = meta;
          },
        }),
        apiRequest<CriticalAlert[]>('/lab/critical-alerts', token),
      ]);
      setOrders(orderList);
      setPage(pageMeta);
      setAlerts(alertList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load lab review data');
    } finally {
      setLoading(false);
    }
  }, [token, labEnabled, setError]);

  useEffect(() => {
    void loadLabData();
  }, [loadLabData]);

  async function loadMoreOrders() {
    if (!token || !labEnabled || !page || page.nextOffset === null) return;
    setLoading(true);
    try {
      let pageMeta: ListPageMetadata | null = null;
      const nextRows = await apiRequest<LabOrder[]>(`/lab/orders?limit=100&offset=${page.nextOffset}`, token, {
        onPage: meta => {
          pageMeta = meta;
        },
      });
      setOrders(prev => appendUniqueById(prev, nextRows));
      setPage(pageMeta);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load more lab orders');
    } finally {
      setLoading(false);
    }
  }

  function handleVerifyResult(order: LabOrder) {
    const idemScope = { op: 'lab-verify', orderId: order.id };
    void run(async () => {
      await apiRequest(`/lab/orders/${order.id}/verify`, token, {
        body: {},
        idempotencyKey: getKey(idemScope),
      });
      dropKey(idemScope);
      setNotice(`Verified ${order.test_name} result for ${order.patient_name}.`);
      await loadLabData();
    });
  }

  function handleAckCritical(alert: CriticalAlert) {
    const idemScope = { op: 'lab-ack', alertId: alert.id };
    void run(async () => {
      await apiRequest(`/lab/critical-alerts/${alert.id}/ack`, token, {
        body: {},
        idempotencyKey: getKey(idemScope),
      });
      dropKey(idemScope);
      setNotice(`Acknowledged critical alert for ${alert.patient_name}.`);
      await loadLabData();
    });
  }

  if (!labEnabled) {
    return (
      <section className="card">
        <p className="empty">Lab module is disabled for this branch.</p>
      </section>
    );
  }

  const busy = action.busy || loading;
  const isDoctor = context?.role === 'doctor';
  const openAlerts = alerts.filter(a => !a.closed_at).length;
  const draftOrders = orders.filter(o => o.status === 'RESULT_DRAFT').length;

  return (
    <>
      <div className="stats">
        <div>
          <strong>{orders.length}</strong>
          <span>Loaded lab orders</span>
        </div>
        <div>
          <strong>{draftOrders}</strong>
          <span>Awaiting verification</span>
        </div>
        <div>
          <strong>{openAlerts}</strong>
          <span>Open critical alerts</span>
        </div>
      </div>

      <section className="card" style={{ marginBottom: '1.4rem' }}>
        <div className="card-title">
          <h2>Critical lab alerts</h2>
          <button type="button" className="secondary" disabled={busy} onClick={() => void loadLabData()}>
            Refresh
          </button>
        </div>
        <p className="muted">Acknowledge critical values promptly to close escalation alerts.</p>
        {alerts.length === 0 ? (
          <p className="empty">{loading ? 'Loading critical alerts…' : 'No critical alerts.'}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Test</th>
                  <th>Created</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {alerts.map(alert => (
                  <tr key={alert.id}>
                    <td>{alert.patient_name}</td>
                    <td>{alert.test_name}</td>
                    <td>{new Date(alert.created_at).toLocaleString()}</td>
                    <td>
                      <StatusPill value={alert.closed_at ? 'ACKNOWLEDGED' : 'OPEN'} />
                    </td>
                    <td>
                      {!alert.closed_at && isDoctor ? (
                        <button type="button" disabled={busy} onClick={() => handleAckCritical(alert)}>
                          Acknowledge critical
                        </button>
                      ) : (
                        <span className="muted">{alert.closed_at ? 'Closed' : 'Doctor only'}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-title">
          <h2>Lab orders &amp; results</h2>
        </div>
        <p className="muted">Verify draft results entered by the laboratory team.</p>
        {orders.length === 0 ? (
          <p className="empty">{loading ? 'Loading lab orders…' : 'No lab orders found.'}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Test</th>
                  <th>Status</th>
                  <th>SLA</th>
                  <th>Result</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {orders.map(order => (
                  <tr key={order.id}>
                    <td>{order.patient_name}</td>
                    <td>
                      <div>{order.test_name}</div>
                      <span className="reference">{order.test_code}</span>
                    </td>
                    <td>
                      <StatusPill value={order.status} />
                    </td>
                    <td>{order.sla ? <StatusPill value={order.sla} /> : '-'}</td>
                    <td>
                      {formatResult(order)}{' '}
                      {order.range_flag && <StatusPill value={order.range_flag} />}{' '}
                      {order.is_critical && !order.range_flag?.startsWith('CRITICAL') && <StatusPill value="CRITICAL" />}
                      {order.ref_range_text && <div className="muted">Ref: {order.ref_range_text}</div>}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                        {order.status === 'RESULT_DRAFT' && isDoctor && (
                          <button type="button" disabled={busy} onClick={() => handleVerifyResult(order)}>
                            Verify result
                          </button>
                        )}
                        {(order.status === 'RESULT_DRAFT' || order.status === 'VERIFIED') && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => {
                              void run(async () => {
                                await downloadApiBlob(`/lab/orders/${order.id}/report`, token, `lab-report-${order.id}.pdf`);
                                setNotice(`Downloaded lab report for ${order.patient_name}.`);
                              });
                            }}
                          >
                            Download PDF
                          </button>
                        )}
                        {order.status !== 'RESULT_DRAFT' && order.status !== 'VERIFIED' && (
                          <span className="muted">-</span>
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
            label="lab orders"
            count={orders.length}
            busy={busy}
            onLoadMore={() => void loadMoreOrders()}
          />
        </div>
      </section>
    </>
  );
}

export function LabReviewView() {
  const action = usePortalAction();

  return (
    <PortalShell
      portal="doctor"
      caption="Doctor portal"
      title="Lab Review"
      subtitle="Verify draft laboratory results and acknowledge critical alerts."
      nav={DOCTOR_NAV}
      defaultEmail={DOCTOR_DEFAULT_EMAIL}
      error={action.error}
      notice={action.notice}
    >
      <LabReviewContent action={action} />
    </PortalShell>
  );
}
