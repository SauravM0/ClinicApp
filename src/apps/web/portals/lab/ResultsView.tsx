'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import { StatusPill } from '../../shared/StatusPill';
import type { LabOrder } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { formatLabResult, LAB_DEFAULT_EMAIL, LAB_NAV } from './LabNav';

export function ResultsView() {
  const { token } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();
  const [orders, setOrders] = useState<LabOrder[]>([]);
  const [orderId, setOrderId] = useState('');
  const [value, setValue] = useState('');
  const [text, setText] = useState('');
  const [unit, setUnit] = useState('');
  const [loading, setLoading] = useState(false);

  const loadOrders = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const rows = await apiRequest<LabOrder[]>('/lab/orders?limit=100&offset=0', token);
      setOrders(rows);
      const active = rows.filter(
        o => !['ORDERED', 'VERIFIED', 'CANCELLED'].includes(o.status),
      );
      setOrderId(prev => {
        const nextId = active.some(o => o.id === prev) ? prev : active[0]?.id ?? '';
        const selected = active.find(o => o.id === nextId);
        if (selected?.unit) setUnit(u => u || selected.unit || '');
        return nextId;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load lab orders');
    } finally {
      setLoading(false);
    }
  }, [token, setError]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const activeOrders = orders.filter(
    o => !['ORDERED', 'VERIFIED', 'CANCELLED'].includes(o.status),
  );

  const selectedOrder = activeOrders.find(o => o.id === orderId);

  const recentDrafts = orders.filter(
    o => o.status === 'RESULT_DRAFT' || o.result_value !== null || o.result_text !== null,
  );

  function handleSaveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!orderId) {
      setError('Select an order eligible for result entry.');
      return;
    }
    const trimmedValue = value.trim();
    const trimmedText = text.trim();
    const trimmedUnit = unit.trim();
    if (!trimmedUnit) {
      setError('Unit is required.');
      return;
    }
    if (!trimmedValue && !trimmedText) {
      setError('Provide a numeric result or a text result.');
      return;
    }
    if (trimmedValue && !Number.isFinite(Number(trimmedValue))) {
      setError('Numeric result must be a valid finite number.');
      return;
    }

    const body = {
      unit: trimmedUnit,
      ...(trimmedValue ? { result_value: Number(trimmedValue) } : {}),
      ...(trimmedText ? { result_text: trimmedText } : {}),
    };

    void run(async () => {
      const keyScope = { action: 'result', orderId, ...body };
      await apiRequest(`/lab/orders/${orderId}/result`, token, {
        body,
        idempotencyKey: getKey(keyScope),
      });
      dropKey(keyScope);
      setValue('');
      setText('');
      setUnit('');
      await loadOrders();
      setNotice('Result draft saved.');
    });
  }

  return (
    <PortalShell
      portal="lab"
      caption="LAB PORTAL"
      title="Result Entry"
      subtitle="Record draft numeric or narrative lab results for collected and in-process orders."
      nav={LAB_NAV}
      defaultEmail={LAB_DEFAULT_EMAIL}
      error={error}
      notice={notice}
    >
      <div className="forms-grid">
        <section className="card">
          <div className="card-title">
            <h2>Enter a result draft</h2>
            <span className="pill">DRAFT</span>
          </div>
          <p className="muted">
            Select an order with a collected sample or active run. Critical values raise an alert for doctor review.
          </p>
          <form onSubmit={handleSaveDraft}>
            <label>
              Order
              <select
                name="order"
                value={orderId}
                onChange={e => {
                  const nextId = e.target.value;
                  setOrderId(nextId);
                  const found = activeOrders.find(o => o.id === nextId);
                  if (found?.unit) setUnit(found.unit);
                }}
                required
                disabled={loading || activeOrders.length === 0}
              >
                {activeOrders.length === 0 ? (
                  <option value="">No orders ready for results</option>
                ) : (
                  activeOrders.map(o => (
                    <option key={o.id} value={o.id}>
                      {o.patient_name} · {o.test_name} ({o.status})
                    </option>
                  ))
                )}
              </select>
            </label>
            {selectedOrder?.ref_range_text && (
              <p className="muted" style={{ marginTop: 0 }}>
                Reference range: <strong>{selectedOrder.ref_range_text} {selectedOrder.unit ?? ''}</strong>
              </p>
            )}
            <div className="field-row">
              <label>
                Numeric value <span>(optional)</span>
                <input
                  name="value"
                  type="number"
                  step="any"
                  value={value}
                  onChange={e => setValue(e.target.value)}
                  placeholder="e.g. 11.8"
                />
              </label>
              <label>
                Unit
                <input
                  name="unit"
                  value={unit}
                  onChange={e => setUnit(e.target.value)}
                  placeholder="e.g. g/dL"
                  maxLength={40}
                  required
                />
              </label>
            </div>
            <label>
              Text / interpretation <span>(optional if numeric entered)</span>
              <textarea
                name="text"
                rows={3}
                value={text}
                onChange={e => setText(e.target.value)}
                maxLength={500}
                placeholder="Qualitative findings or bench notes"
              />
            </label>
            <button type="submit" disabled={busy || loading || !orderId}>
              {busy ? 'Saving…' : 'Save result draft'}
            </button>
          </form>
        </section>

        <section className="card">
          <div className="card-title">
            <h2>Recent result drafts</h2>
            <span className="pill">{recentDrafts.length}</span>
          </div>
          <p className="muted">
            Draft results await doctor sign-off on the Lab TAT Board before becoming immutable.
          </p>

          {recentDrafts.length === 0 ? (
            <p className="empty">
              {loading ? 'Loading recent drafts…' : 'No result drafts recorded yet.'}
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Test</th>
                    <th>State</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {recentDrafts.map(order => (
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
                        {formatLabResult(order)}{' '}
                        {order.range_flag && <StatusPill value={order.range_flag} />}
                        {order.is_critical && !order.range_flag?.startsWith('CRITICAL') && <StatusPill value="CRITICAL" />}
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
