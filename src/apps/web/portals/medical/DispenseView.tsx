'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, rupees } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { appendUniqueById, type ListPageMetadata } from '../../shared/list-pagination';
import { PaginationBar } from '../../shared/PaginationBar';
import { PortalShell } from '../../shared/PortalShell';
import type { PharmacyItem, Visit } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  isPharmacyOperator,
  MEDICAL_CAPTION,
  MEDICAL_DEFAULT_EMAIL,
  MEDICAL_NAV,
} from './MedicalNav';

interface DispensePick {
  sku: string;
  batchId: string;
  quantity: number;
}

interface DispenseResult {
  id: string;
  invoice_id: string;
  invoice_type: string;
  subtotal_paise?: number;
  tax_paise?: number;
  total_paise?: number;
  dispense_status?: string;
  partial_items?: { sku: string; requested_quantity: number; dispensed_quantity: number; remaining_quantity: number }[];
  picks: DispensePick[];
}

interface SignedRxView {
  signed: boolean;
  medications: { display_name?: string; dose?: string; route?: string; frequency?: string; duration?: string; instructions?: string }[];
}

export function DispenseView() {
  const { token, context, moduleEnabled } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();
  const [visits, setVisits] = useState<Visit[]>([]);
  const [visitPage, setVisitPage] = useState<ListPageMetadata>();
  const [items, setItems] = useState<PharmacyItem[]>([]);
  const [visitId, setVisitId] = useState('');
  const [sku, setSku] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [address, setAddress] = useState('');
  const [allowPartial, setAllowPartial] = useState(false);
  const [signedRx, setSignedRx] = useState<SignedRxView | null>(null);
  const [lastResult, setLastResult] = useState<DispenseResult | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const canDispense = isPharmacyOperator(context?.role);
  const pharmacyEnabled = moduleEnabled('PHARMACY');

  useEffect(() => {
    if (!token || !context || !pharmacyEnabled) return;
    let active = true;
    Promise.all([
      apiRequest<Visit[]>('/visits?limit=100&offset=0', token, {
        onPage: meta => {
          if (active) setVisitPage(meta);
        },
      }),
      apiRequest<PharmacyItem[]>('/pharmacy/items', token),
    ])
      .then(([visitRows, itemRows]) => {
        if (!active) return;
        setVisits(visitRows);
        setItems(itemRows);
        setVisitId(prev => prev || visitRows[0]?.id || '');
        setSku(prev => prev || itemRows[0]?.sku || '');
      })
      .catch(err => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load dispense workspace');
      });

    return () => {
      active = false;
    };
  }, [token, context, pharmacyEnabled, setError]);

  useEffect(() => {
    if (!token || !visitId || !pharmacyEnabled) {
      setSignedRx(null);
      return;
    }
    apiRequest<SignedRxView>(`/pharmacy/prescriptions?visit_id=${visitId}`, token)
      .then(rx => setSignedRx(rx && Array.isArray(rx.medications) ? rx : null))
      .catch(() => setSignedRx(null));
  }, [token, visitId, pharmacyEnabled]);

  const handleLoadMoreVisits = useCallback(async () => {
    if (!token || visitPage?.nextOffset === null || visitPage?.nextOffset === undefined) return;
    setLoadingMore(true);
    try {
      const nextRows = await apiRequest<Visit[]>(
        `/visits?limit=100&offset=${visitPage.nextOffset}`,
        token,
        { onPage: setVisitPage },
      );
      setVisits(prev => appendUniqueById(prev, nextRows));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load more visits');
    } finally {
      setLoadingMore(false);
    }
  }, [token, visitPage, setError]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;

    void run(async () => {
      const selectedVisit = visits.find(v => v.id === visitId);
      if (!selectedVisit) throw new Error('Select a patient visit.');
      if (!sku) throw new Error('Select a pharmacy SKU.');
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty <= 0 || qty > 9999) {
        throw new Error('Enter a whole quantity between 1 and 9999.');
      }
      const patientAddress = address.trim();
      if (!patientAddress) throw new Error('Enter the patient address.');

      const body = {
        patient_id: selectedVisit.patient_id,
        visit_id: selectedVisit.id,
        patient_address: patientAddress,
        ...(allowPartial ? { allow_partial: true } : {}),
        items: [{ sku, quantity: qty }],
      };
      const idempotencyKey = getKey(body);
      const result = await apiRequest<DispenseResult>('/pharmacy/dispense', token, {
        body,
        idempotencyKey,
      });
      dropKey(body);
      setLastResult(result);
      setQuantity('1');
      setAddress('');
      const pickedQty = result.picks.reduce((s, p) => s + p.quantity, 0);
      setNotice(
        result.dispense_status === 'PARTIAL'
          ? `Partially dispensed ${pickedQty} × ${sku} (${result.picks.length} FEFO batch pick(s)).`
          : `Dispensed ${pickedQty} × ${sku} (${result.picks.length} FEFO batch pick(s)).`,
      );
    });
  }

  return (
    <PortalShell
      portal="medical"
      caption={MEDICAL_CAPTION}
      title="FEFO Dispense"
      subtitle="Pick earliest-expiry sellable batches, enforce Schedule H1/X rules, and append to the pharmacy invoice."
      nav={MEDICAL_NAV}
      error={error}
      notice={notice}
      defaultEmail={MEDICAL_DEFAULT_EMAIL}
    >
      {!pharmacyEnabled ? (
        <section className="card">
          <p className="muted">Pharmacy module is disabled for this branch.</p>
        </section>
      ) : (
        <div className="forms-grid">
          <section className="card">
            <div className="card-title">
              <h2>Dispense stock</h2>
              <span className="pill">FEFO</span>
            </div>
            <p className="muted">
              {canDispense
                ? 'Select a visit, SKU, quantity, and patient address (required for Schedule H1 register).'
                : 'Dispensing requires a pharmacist or admin role.'}
            </p>
            <form onSubmit={handleSubmit}>
              <label>
                Visit
                <select
                  name="visit"
                  value={visitId}
                  onChange={e => setVisitId(e.target.value)}
                  disabled={busy || !canDispense}
                  required
                >
                  {visits.length === 0 && <option value="">No visits loaded</option>}
                  {visits.map(v => (
                    <option key={v.id} value={v.id}>
                      #{v.token_no} · {v.patient_name} ({v.uhid}) · {v.state}
                    </option>
                  ))}
                </select>
              </label>
              <PaginationBar
                page={visitPage}
                label="visits"
                count={visits.length}
                busy={loadingMore}
                onLoadMore={() => void handleLoadMoreVisits()}
              />
              <div className="field-row">
                <label>
                  SKU
                  <select
                    name="sku"
                    value={sku}
                    onChange={e => setSku(e.target.value)}
                    disabled={busy || !canDispense}
                    required
                  >
                    {items.length === 0 && <option value="">No active SKUs</option>}
                    {items.map(item => (
                      <option key={item.id} value={item.sku}>
                        {item.sku} — {item.brand_name} ({item.schedule_class})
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
                    disabled={busy || !canDispense}
                    required
                  />
                </label>
              </div>
              <label>
                Patient address
                <input
                  name="address"
                  type="text"
                  maxLength={240}
                  placeholder="House / street / city"
                  value={address}
                  onChange={e => setAddress(e.target.value)}
                  disabled={busy || !canDispense}
                  required
                />
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={allowPartial}
                  onChange={e => setAllowPartial(e.target.checked)}
                  disabled={busy || !canDispense}
                />
                Allow partial dispense if batch stock is below requested quantity
              </label>
              <button type="submit" disabled={busy || !canDispense || !visitId || !sku}>
                {busy ? 'Dispensing…' : 'Dispense stock'}
              </button>
            </form>
            {signedRx && (
              <div style={{ marginTop: '1rem', borderTop: '1px solid #e2e8f0', paddingTop: '0.75rem' }}>
                <strong>Signed e-Prescription for selected visit</strong>
                {!signedRx.signed || signedRx.medications.length === 0 ? (
                  <p className="muted" style={{ marginBottom: 0 }}>No signed prescription medications for this visit.</p>
                ) : (
                  <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.1rem' }}>
                    {signedRx.medications.map((m, idx) => (
                      <li key={idx}>
                        <strong>{m.display_name}</strong> · {m.dose} · {m.route} · {m.frequency} · {m.duration}
                        {m.instructions ? ` (${m.instructions})` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-title">
              <h2>Last dispense picks</h2>
              <span className="pill">{lastResult?.dispense_status ?? 'AUDIT TRAIL'}</span>
            </div>
            <p className="muted">Batch allocations and linked pharmacy draft invoice from your latest dispense.</p>
            {!lastResult ? (
              <p className="empty">Submit a dispense request to view FEFO batch picks.</p>
            ) : (
              <div>
                <p className="muted">
                  Dispense <span className="reference">{lastResult.id}</span> · Invoice{' '}
                  <span className="reference">{lastResult.invoice_id}</span>
                  {lastResult.total_paise !== undefined && (
                    <>
                      {' '}· Subtotal {rupees(lastResult.subtotal_paise ?? 0)} + GST {rupees(lastResult.tax_paise ?? 0)} ={' '}
                      <strong>{rupees(lastResult.total_paise)}</strong>
                    </>
                  )}
                </p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>SKU</th>
                        <th>Batch ID</th>
                        <th>Quantity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lastResult.picks.map((pick, idx) => (
                        <tr key={`${pick.batchId}-${idx}`}>
                          <td>{pick.sku}</td>
                          <td className="reference">{pick.batchId}</td>
                          <td>{pick.quantity}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </PortalShell>
  );
}
