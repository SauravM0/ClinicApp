'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import type { LabOrder, LabTest, Visit } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  collectLabSample,
  LAB_DEFAULT_EMAIL,
  LAB_NAV,
  startLabProcess,
} from './LabNav';

export function OrdersView() {
  const { token } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();
  const [visits, setVisits] = useState<Visit[]>([]);
  const [catalog, setCatalog] = useState<LabTest[]>([]);
  const [orders, setOrders] = useState<LabOrder[]>([]);
  const [visitId, setVisitId] = useState('');
  const [testCode, setTestCode] = useState('');
  const [loading, setLoading] = useState(false);

  const loadData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [visitRows, catalogRows, orderRows] = await Promise.all([
        apiRequest<Visit[]>('/visits?limit=100&offset=0', token),
        apiRequest<LabTest[]>('/lab/catalog', token),
        apiRequest<LabOrder[]>('/lab/orders?limit=100&offset=0', token),
      ]);
      setVisits(visitRows);
      setCatalog(catalogRows);
      setOrders(orderRows);
      setVisitId(prev => prev || visitRows[0]?.id || '');
      setTestCode(prev => prev || catalogRows[0]?.code || '');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load lab orders workspace');
    } finally {
      setLoading(false);
    }
  }, [token, setError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function handleCreateOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const visit = visits.find(v => v.id === visitId);
    if (!visit) {
      setError('Select a visit before creating a lab order.');
      return;
    }
    if (!testCode) {
      setError('Select a lab test from the catalog.');
      return;
    }
    const body = {
      patient_id: visit.patient_id,
      visit_id: visit.id,
      test_code: testCode,
    };
    void run(async () => {
      await apiRequest<LabOrder>('/lab/orders', token, {
        body,
        idempotencyKey: getKey(body),
      });
      dropKey(body);
      await loadData();
      setNotice(`Lab test ${testCode} ordered for ${visit.patient_name}.`);
    });
  }

  function handleCollectSample(orderId: string) {
    void run(async () => {
      const barcode = await collectLabSample(token, orderId, getKey, dropKey);
      await loadData();
      setNotice(`Sample collected (${barcode}).`);
    });
  }

  function handleStartProcess(orderId: string) {
    void run(async () => {
      await startLabProcess(token, orderId, getKey, dropKey);
      await loadData();
      setNotice('Lab order moved to IN_PROCESS.');
    });
  }

  const activeOrders = orders.filter(
    o => o.status !== 'VERIFIED' && o.status !== 'CANCELLED',
  );

  return (
    <PortalShell
      portal="lab"
      caption="LAB PORTAL"
      title="Orders & Samples"
      subtitle="Create new lab orders for clinic visits, collect barcoded samples, and start processing."
      nav={LAB_NAV}
      defaultEmail={LAB_DEFAULT_EMAIL}
      error={error}
      notice={notice}
    >
      <div className="forms-grid">
        <section className="card">
          <div className="card-title">
            <h2>Order a lab test</h2>
            <span className="pill">CATALOG</span>
          </div>
          <p className="muted">
            Link a diagnostic order to an active patient visit using the branch test catalog.
          </p>
          <form onSubmit={handleCreateOrder}>
            <label>
              Visit
              <select
                name="visit"
                value={visitId}
                onChange={e => setVisitId(e.target.value)}
                required
                disabled={loading || visits.length === 0}
              >
                {visits.length === 0 ? (
                  <option value="">No visits available</option>
                ) : (
                  visits.map(v => (
                    <option key={v.id} value={v.id}>
                      Token #{v.token_no} · {v.patient_name} ({v.uhid}) · {v.state}
                    </option>
                  ))
                )}
              </select>
            </label>
            <label>
              Test
              <select
                name="test"
                value={testCode}
                onChange={e => setTestCode(e.target.value)}
                required
                disabled={loading || catalog.length === 0}
              >
                {catalog.length === 0 ? (
                  <option value="">No tests in catalog</option>
                ) : (
                  catalog.map(t => (
                    <option key={t.id} value={t.code}>
                      {t.code} · {t.name} (TAT {t.tat_target_minutes}m)
                    </option>
                  ))
                )}
              </select>
            </label>
            <button type="submit" disabled={busy || loading || !visitId || !testCode}>
              {busy ? 'Submitting…' : 'Order lab test'}
            </button>
          </form>
        </section>

        <section className="card">
          <div className="card-title">
            <h2>Active orders queue</h2>
            <span className="pill">{activeOrders.length}</span>
          </div>
          <p className="muted">
            Collect barcoded samples for new orders or move collected samples into processing.
          </p>

          {activeOrders.length === 0 ? (
            <p className="empty">
              {loading ? 'Loading active orders…' : 'No active lab orders in the queue.'}
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Test</th>
                    <th>State</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {activeOrders.map(order => (
                    <tr key={order.id}>
                      <td>{order.patient_name}</td>
                      <td>
                        {order.test_name}{' '}
                        <span className="reference">{order.test_code}</span>
                      </td>
                      <td>
                        <span className="pill">{order.status}</span>
                      </td>
                      <td>
                        {order.status === 'ORDERED' && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => handleCollectSample(order.id)}
                          >
                            Collect sample
                          </button>
                        )}
                        {order.status === 'SAMPLE_COLLECTED' && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => handleStartProcess(order.id)}
                          >
                            Start process
                          </button>
                        )}
                        {order.status !== 'ORDERED' &&
                          order.status !== 'SAMPLE_COLLECTED' && <span>—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </PortalShell>
  );
}
