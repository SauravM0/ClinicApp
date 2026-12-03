'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { appendUniqueById, type ListPageMetadata } from '../../shared/list-pagination';
import { PaginationBar } from '../../shared/PaginationBar';
import { PortalShell } from '../../shared/PortalShell';
import { StatusPill } from '../../shared/StatusPill';
import type { LabOrder } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  collectLabSample,
  formatLabResult,
  LAB_DEFAULT_EMAIL,
  LAB_NAV,
  startLabProcess,
} from './LabNav';

export function TatBoardView() {
  const { token, context } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();
  const [orders, setOrders] = useState<LabOrder[]>([]);
  const [page, setPage] = useState<ListPageMetadata>();
  const [loading, setLoading] = useState(false);

  const loadOrders = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const rows = await apiRequest<LabOrder[]>('/lab/orders?limit=100&offset=0', token, {
        onPage: setPage,
      });
      setOrders(rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load lab orders');
    } finally {
      setLoading(false);
    }
  }, [token, setError]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  async function loadMore() {
    if (!token || page?.nextOffset === null || page?.nextOffset === undefined) return;
    setLoading(true);
    try {
      const rows = await apiRequest<LabOrder[]>(
        `/lab/orders?limit=100&offset=${page.nextOffset}`,
        token,
        { onPage: setPage },
      );
      setOrders(prev => appendUniqueById(prev, rows));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load more lab orders');
    } finally {
      setLoading(false);
    }
  }

  function handleCollectSample(orderId: string) {
    void run(async () => {
      const barcode = await collectLabSample(token, orderId, getKey, dropKey);
      await loadOrders();
      setNotice(`Sample collected (${barcode}).`);
    });
  }

  function handleStartProcess(orderId: string) {
    void run(async () => {
      await startLabProcess(token, orderId, getKey, dropKey);
      await loadOrders();
      setNotice('Lab order moved to IN_PROCESS.');
    });
  }

  function handleVerifyResult(orderId: string) {
    void run(async () => {
      const keyScope = { action: 'verify', orderId };
      await apiRequest(`/lab/orders/${orderId}/verify`, token, {
        body: {},
        idempotencyKey: getKey(keyScope),
      });
      dropKey(keyScope);
      await loadOrders();
      setNotice('Lab result verified.');
    });
  }

  const pendingCount = orders.filter(
    o => o.status !== 'VERIFIED' && o.status !== 'CANCELLED',
  ).length;
  const slaAlertCount = orders.filter(
    o => o.sla === 'WARNING' || o.sla === 'BREACHED',
  ).length;

  return (
    <PortalShell
      portal="lab"
      caption="LAB PORTAL"
      title="Lab TAT Board"
      subtitle="Turnaround SLA monitoring, sample lifecycle, and doctor result verification."
      nav={LAB_NAV}
      defaultEmail={LAB_DEFAULT_EMAIL}
      error={error}
      notice={notice}
    >
      <section className="stats">
        <div>
          <strong>{orders.length}</strong>
          <span>Total loaded</span>
        </div>
        <div>
          <strong>{pendingCount}</strong>
          <span>Pending</span>
        </div>
        <div>
          <strong>{slaAlertCount}</strong>
          <span>SLA warning / breach</span>
        </div>
      </section>

      <section className="card">
        <div className="card-title">
          <h2>Lab orders &amp; SLA queue</h2>
          <button
            type="button"
            className="secondary"
            disabled={loading || busy}
            onClick={() => void loadOrders()}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        <p className="muted">
          Track sample collection, processing, draft entry, and doctor verification across all active lab orders.
        </p>

        {orders.length === 0 ? (
          <p className="empty">{loading ? 'Loading lab orders…' : 'No lab orders found.'}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Test</th>
                  <th>State</th>
                  <th>SLA</th>
                  <th>Result</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {orders.map(order => (
                  <tr key={order.id}>
                    <td>{order.patient_name}</td>
                    <td>
                      {order.test_name}{' '}
                      <span className="reference">{order.test_code}</span>
                    </td>
                    <td>
                      <StatusPill value={order.status} />
                    </td>
                    <td>
                      {order.sla ? <StatusPill value={order.sla} /> : '—'}
                    </td>
                    <td>
                      {formatLabResult(order)}{' '}
                      {order.is_critical && <StatusPill value="CRITICAL" />}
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
                      {order.status === 'RESULT_DRAFT' && context?.role === 'doctor' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleVerifyResult(order.id)}
                        >
                          Verify result
                        </button>
                      )}
                      {order.status === 'RESULT_DRAFT' && context?.role !== 'doctor' && (
                        <span className="muted">Doctor sign-off required</span>
                      )}
                      {order.status !== 'ORDERED' &&
                        order.status !== 'SAMPLE_COLLECTED' &&
                        order.status !== 'RESULT_DRAFT' && <span>—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <PaginationBar
          page={page}
          label="lab orders"
          count={orders.length}
          busy={busy || loading}
          onLoadMore={() => void loadMore()}
        />
      </section>
    </PortalShell>
  );
}
