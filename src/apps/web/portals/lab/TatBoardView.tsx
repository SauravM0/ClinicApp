'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest, downloadApiBlob } from '../../shared/api';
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
  const [statusFilter, setStatusFilter] = useState('');
  const [searchFilter, setSearchFilter] = useState('');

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

  const filteredOrders = orders.filter(order => {
    if (statusFilter && order.status !== statusFilter) return false;
    if (searchFilter.trim()) {
      const q = searchFilter.trim().toLowerCase();
      return (
        order.patient_name.toLowerCase().includes(q) ||
        order.test_name.toLowerCase().includes(q) ||
        order.test_code.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const pendingCount = orders.filter(
    o => o.status !== 'VERIFIED' && o.status !== 'CANCELLED',
  ).length;
  const slaAlertCount = orders.filter(
    o => o.sla === 'WARNING' || o.sla === 'BREACHED',
  ).length;

  function handleDownloadReport(order: LabOrder) {
    void run(async () => {
      await downloadApiBlob(`/lab/orders/${order.id}/report`, token, `lab-report-${order.id}.pdf`);
      setNotice(`Downloaded PDF lab report for ${order.patient_name}.`);
    });
  }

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

        <div className="field-row" style={{ marginBottom: '0.75rem' }}>
          <label>
            Search orders
            <input
              value={searchFilter}
              onChange={e => setSearchFilter(e.target.value)}
              placeholder="Patient, test name, or code"
            />
          </label>
          <label>
            Status
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="ORDERED">ORDERED</option>
              <option value="SAMPLE_COLLECTED">SAMPLE_COLLECTED</option>
              <option value="IN_PROCESS">IN_PROCESS</option>
              <option value="RESULT_DRAFT">RESULT_DRAFT</option>
              <option value="VERIFIED">VERIFIED</option>
            </select>
          </label>
        </div>

        {filteredOrders.length === 0 ? (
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
                  <th>Result / Range</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.map(order => (
                  <tr key={order.id}>
                    <td>{order.patient_name}</td>
                    <td>
                      {order.test_name}{' '}
                      <span className="reference">{order.test_code}</span>
                      {order.sample_barcode && <div className="muted">Barcode: {order.sample_barcode}</div>}
                    </td>
                    <td>
                      <StatusPill value={order.status} />
                    </td>
                    <td>
                      {order.sla ? <StatusPill value={order.sla} /> : '—'}
                    </td>
                    <td>
                      {formatLabResult(order)}{' '}
                      {order.range_flag && <StatusPill value={order.range_flag} />}{' '}
                      {order.is_critical && !order.range_flag?.startsWith('CRITICAL') && <StatusPill value="CRITICAL" />}
                      {order.ref_range_text && <div className="muted">Ref: {order.ref_range_text} {order.unit ?? ''}</div>}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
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
                        {(order.status === 'RESULT_DRAFT' || order.status === 'VERIFIED') && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => handleDownloadReport(order)}
                          >
                            Download PDF
                          </button>
                        )}
                        {order.status === 'RESULT_DRAFT' && context?.role !== 'doctor' && (
                          <span className="muted">Doctor sign-off required</span>
                        )}
                      </div>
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
