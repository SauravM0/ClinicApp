'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import type { IpdAdmission, PharmacyBatch, PharmacyItem, WardIndent } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  formatIstTimestamp,
  MEDICAL_CAPTION,
  MEDICAL_DEFAULT_EMAIL,
  MEDICAL_NAV,
} from './MedicalNav';

const INDENT_OPERATOR_ROLES = new Set(['nurse', 'pharmacist', 'admin']);
const INDENT_VIEW_ROLES = new Set(['nurse', 'pharmacist', 'billing', 'admin']);

export function WardStockView() {
  const { token, context, moduleEnabled } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();
  const [admissions, setAdmissions] = useState<IpdAdmission[]>([]);
  const [items, setItems] = useState<PharmacyItem[]>([]);
  const [batches, setBatches] = useState<PharmacyBatch[]>([]);
  const [selectedAdmissionId, setSelectedAdmissionId] = useState('');
  const [indents, setIndents] = useState<WardIndent[]>([]);
  const [sku, setSku] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [returnQtyByIndent, setReturnQtyByIndent] = useState<Record<string, string>>({});

  const ipdEnabled = moduleEnabled('IPD');
  const canViewIndents = Boolean(context && INDENT_VIEW_ROLES.has(context.role));
  const canIssue = Boolean(context && (INDENT_OPERATOR_ROLES.has(context.role) || context.role === 'doctor'));
  const canReturnOrClear = Boolean(context && INDENT_OPERATOR_ROLES.has(context.role));

  const loadIndents = useCallback(
    async (admissionId: string) => {
      if (!token || !admissionId || !canViewIndents || !ipdEnabled) {
        setIndents([]);
        return;
      }
      const rows = await apiRequest<WardIndent[]>(`/ipd/admissions/${admissionId}/indents`, token);
      setIndents(rows);
    },
    [token, canViewIndents, ipdEnabled],
  );

  const refreshAll = useCallback(
    async (admissionId: string) => {
      if (!token || !ipdEnabled) return;
      const [, batchRows] = await Promise.all([
        loadIndents(admissionId),
        apiRequest<PharmacyBatch[]>('/pharmacy/batches', token),
      ]);
      setBatches(batchRows);
    },
    [token, ipdEnabled, loadIndents],
  );

  useEffect(() => {
    if (!token || !context || !ipdEnabled) return;
    let active = true;
    Promise.all([
      apiRequest<IpdAdmission[]>('/ipd/admissions', token),
      apiRequest<PharmacyItem[]>('/pharmacy/items', token),
      apiRequest<PharmacyBatch[]>('/pharmacy/batches', token),
    ])
      .then(([admissionRows, itemRows, batchRows]) => {
        if (!active) return;
        setAdmissions(admissionRows);
        setItems(itemRows);
        setBatches(batchRows);
        setSku(prev => prev || itemRows[0]?.sku || '');
        const defaultAdm = admissionRows.find(a => a.status === 'ADMITTED') ?? admissionRows[0];
        setSelectedAdmissionId(prev => prev || defaultAdm?.id || '');
      })
      .catch(err => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load IPD ward stock data');
      });

    return () => {
      active = false;
    };
  }, [token, context, ipdEnabled, setError]);

  useEffect(() => {
    if (!selectedAdmissionId || !canViewIndents || !ipdEnabled) {
      setIndents([]);
      return;
    }
    loadIndents(selectedAdmissionId).catch(err => {
      setError(err instanceof Error ? err.message : 'Unable to load ward indents');
    });
  }, [selectedAdmissionId, canViewIndents, ipdEnabled, loadIndents, setError]);

  const selectedAdmission = admissions.find(a => a.id === selectedAdmissionId) ?? null;

  function handleIssue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !selectedAdmissionId || !canIssue) return;

    void run(async () => {
      if (!sku) throw new Error('Select a pharmacy SKU.');
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty <= 0 || qty > 9999) {
        throw new Error('Enter a whole quantity between 1 and 9999.');
      }
      const body = { sku, quantity: qty };
      const idempotencyKey = getKey({ admissionId: selectedAdmissionId, ...body });
      await apiRequest<WardIndent>(`/ipd/admissions/${selectedAdmissionId}/indents`, token, {
        body,
        idempotencyKey,
      });
      dropKey({ admissionId: selectedAdmissionId, ...body });
      setQuantity('1');
      await refreshAll(selectedAdmissionId);
      setNotice(`Issued ${qty} × ${sku} to ward indent.`);
    });
  }

  function handleReturn(indent: WardIndent) {
    if (!token || !canReturnOrClear) return;
    void run(async () => {
      const unreturned = indent.quantity - indent.returned_qty;
      const raw = returnQtyByIndent[indent.id] ?? '1';
      const qty = Number(raw);
      if (!Number.isInteger(qty) || qty <= 0 || qty > unreturned) {
        throw new Error(`Enter a whole return quantity between 1 and ${unreturned}.`);
      }
      const body = { quantity: qty };
      const idempotencyKey = getKey({ indentId: indent.id, action: 'return', ...body });
      await apiRequest<WardIndent>(`/ipd/indents/${indent.id}/return`, token, {
        body,
        idempotencyKey,
      });
      dropKey({ indentId: indent.id, action: 'return', ...body });
      await refreshAll(selectedAdmissionId);
      setNotice(`Recorded return of ${qty} × ${indent.sku}.`);
    });
  }

  function handleClear(indent: WardIndent) {
    if (!token || !canReturnOrClear) return;
    void run(async () => {
      const idempotencyKey = getKey({ indentId: indent.id, action: 'clear' });
      await apiRequest<WardIndent>(`/ipd/indents/${indent.id}/clear`, token, {
        body: {},
        idempotencyKey,
      });
      dropKey({ indentId: indent.id, action: 'clear' });
      await refreshAll(selectedAdmissionId);
      setNotice(`Cleared ward indent for ${indent.sku}.`);
    });
  }

  const sellableBySku = new Map<string, number>();
  for (const batch of batches) {
    if (!batch.quarantined && batch.qty_on_hand > 0) {
      sellableBySku.set(batch.sku, (sellableBySku.get(batch.sku) ?? 0) + batch.qty_on_hand);
    }
  }

  return (
    <PortalShell
      portal="medical"
      caption={MEDICAL_CAPTION}
      title="IPD Ward Stock"
      subtitle="Issue FEFO ward indents to active admissions, record unused returns, and clear indents before discharge."
      nav={MEDICAL_NAV}
      error={error}
      notice={notice}
      defaultEmail={MEDICAL_DEFAULT_EMAIL}
    >
      {!ipdEnabled ? (
        <section className="card">
          <p className="muted">IPD module is disabled for this branch.</p>
        </section>
      ) : (
        <div className="forms-grid">
          <section className="card">
            <div className="card-title">
              <h2>Issue ward stock</h2>
              <span className="pill">IPD INDENT</span>
            </div>
            <p className="muted">Select an active inpatient admission and issue stock from FEFO pharmacy batches.</p>
            <form onSubmit={handleIssue}>
              <label>
                Admission
                <select
                  name="admission"
                  value={selectedAdmissionId}
                  onChange={e => setSelectedAdmissionId(e.target.value)}
                  disabled={busy}
                >
                  {admissions.length === 0 && <option value="">No admissions available</option>}
                  {admissions.map(adm => (
                    <option key={adm.id} value={adm.id}>
                      {adm.patient_name} ({adm.uhid}) · {adm.ward_code}/{adm.bed_code} · {adm.status}
                    </option>
                  ))}
                </select>
              </label>
              <div className="field-row">
                <label>
                  SKU
                  <select
                    name="sku"
                    value={sku}
                    onChange={e => setSku(e.target.value)}
                    disabled={busy || !canIssue}
                    required
                  >
                    {items.length === 0 && <option value="">No active SKUs</option>}
                    {items.map(item => (
                      <option key={item.id} value={item.sku}>
                        {item.sku} — {item.brand_name} (avail {sellableBySku.get(item.sku) ?? 0})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Quantity
                  <input
                    name="quantity"
                    type="number"
                    min={1}
                    max={9999}
                    step={1}
                    value={quantity}
                    onChange={e => setQuantity(e.target.value)}
                    disabled={busy || !canIssue}
                    required
                  />
                </label>
              </div>
              {selectedAdmission && selectedAdmission.status !== 'ADMITTED' && (
                <p className="muted">Ward stock can only be issued while admission status is ADMITTED.</p>
              )}
              <button
                type="submit"
                disabled={
                  busy ||
                  !canIssue ||
                  !selectedAdmission ||
                  selectedAdmission.status !== 'ADMITTED' ||
                  !sku
                }
              >
                {busy ? 'Issuing…' : 'Issue ward stock'}
              </button>
            </form>
          </section>

          <section className="card">
            <div className="card-title">
              <h2>Admission ward indents</h2>
              <span className="pill">{indents.length} INDENTS</span>
            </div>
            {!canViewIndents ? (
              <p className="empty">Viewing ward indents requires nurse, pharmacist, billing, or admin access.</p>
            ) : !selectedAdmissionId ? (
              <p className="empty">Select an admission to inspect ward indents.</p>
            ) : indents.length === 0 ? (
              <p className="empty">No ward indents recorded for this admission.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>SKU / Drug</th>
                      <th>Issued</th>
                      <th>Returned</th>
                      <th>Status</th>
                      <th>Created</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {indents.map(indent => {
                      const unreturned = indent.quantity - indent.returned_qty;
                      const returnVal = returnQtyByIndent[indent.id] ?? '1';
                      return (
                        <tr key={indent.id}>
                          <td>
                            <span className="reference">{indent.sku}</span> · {indent.brand_name}
                          </td>
                          <td>{indent.quantity}</td>
                          <td>{indent.returned_qty}</td>
                          <td>{indent.status}</td>
                          <td>{formatIstTimestamp(indent.created_at)}</td>
                          <td>
                            {indent.status === 'ISSUED' && canReturnOrClear ? (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.4rem', alignItems: 'center' }}>
                                <input
                                  aria-label={`Return quantity for ${indent.sku}`}
                                  type="number"
                                  min={1}
                                  max={Math.max(1, unreturned)}
                                  step={1}
                                  value={returnVal}
                                  onChange={e =>
                                    setReturnQtyByIndent(prev => ({ ...prev, [indent.id]: e.target.value }))
                                  }
                                  style={{ width: '5rem', minHeight: '36px', padding: '.4rem' }}
                                  disabled={busy}
                                />
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={busy || unreturned <= 0}
                                  onClick={() => handleReturn(indent)}
                                >
                                  Record return
                                </button>
                                <button type="button" disabled={busy} onClick={() => handleClear(indent)}>
                                  Clear for discharge
                                </button>
                              </div>
                            ) : (
                              <span className="muted">
                                {indent.status === 'ISSUED' ? 'Read-only' : indent.status}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </PortalShell>
  );
}
