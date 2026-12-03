'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { appendUniqueById, type ListPageMetadata } from '../../shared/list-pagination';
import { PaginationBar } from '../../shared/PaginationBar';
import { PortalShell } from '../../shared/PortalShell';
import type { Patient, PharmacyBatch, PharmacyReturn } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  formatIstTimestamp,
  isPharmacyOperator,
  MEDICAL_CAPTION,
  MEDICAL_DEFAULT_EMAIL,
  MEDICAL_NAV,
  shortIsoDate,
} from './MedicalNav';

export function ReturnsView() {
  const { token, context, moduleEnabled } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();
  const [patients, setPatients] = useState<Patient[]>([]);
  const [patientPage, setPatientPage] = useState<ListPageMetadata>();
  const [batches, setBatches] = useState<PharmacyBatch[]>([]);
  const [returns, setReturns] = useState<PharmacyReturn[]>([]);
  const [patientId, setPatientId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);

  const canManageReturns = isPharmacyOperator(context?.role);
  const pharmacyEnabled = moduleEnabled('PHARMACY');

  const loadReturnsQueue = useCallback(async () => {
    if (!token || !canManageReturns || !pharmacyEnabled) return;
    const rows = await apiRequest<PharmacyReturn[]>('/pharmacy/returns', token);
    setReturns(rows);
  }, [token, canManageReturns, pharmacyEnabled]);

  useEffect(() => {
    if (!token || !context || !pharmacyEnabled) return;
    let active = true;
    const returnsPromise = canManageReturns
      ? apiRequest<PharmacyReturn[]>('/pharmacy/returns', token)
      : Promise.resolve<PharmacyReturn[]>([]);

    Promise.all([
      apiRequest<Patient[]>('/patients?limit=100&offset=0', token, {
        onPage: meta => {
          if (active) setPatientPage(meta);
        },
      }),
      apiRequest<PharmacyBatch[]>('/pharmacy/batches', token),
      returnsPromise,
    ])
      .then(([patientRows, batchRows, returnRows]) => {
        if (!active) return;
        setPatients(patientRows);
        setBatches(batchRows);
        setReturns(returnRows);
        setPatientId(prev => prev || patientRows[0]?.id || '');
        setBatchId(prev => prev || batchRows[0]?.id || '');
      })
      .catch(err => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load pharmacy returns');
      });

    return () => {
      active = false;
    };
  }, [token, context, canManageReturns, pharmacyEnabled, setError]);

  const handleLoadMorePatients = useCallback(async () => {
    if (!token || patientPage?.nextOffset === null || patientPage?.nextOffset === undefined) return;
    setLoadingMore(true);
    try {
      const nextRows = await apiRequest<Patient[]>(
        `/patients?limit=100&offset=${patientPage.nextOffset}`,
        token,
        { onPage: setPatientPage },
      );
      setPatients(prev => appendUniqueById(prev, nextRows));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load more patients');
    } finally {
      setLoadingMore(false);
    }
  }, [token, patientPage, setError]);

  function handleCreateReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !canManageReturns) return;

    void run(async () => {
      if (!patientId) throw new Error('Select a patient.');
      if (!batchId) throw new Error('Select a pharmacy batch.');
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty <= 0 || qty > 9999) {
        throw new Error('Enter a whole quantity between 1 and 9999.');
      }
      const trimmedReason = reason.trim();
      if (!trimmedReason) throw new Error('Enter a return reason.');

      const body = {
        patient_id: patientId,
        batch_id: batchId,
        quantity: qty,
        reason: trimmedReason,
      };
      const idempotencyKey = getKey(body);
      await apiRequest<PharmacyReturn>('/pharmacy/returns', token, { body, idempotencyKey });
      dropKey(body);
      setQuantity('1');
      setReason('');
      await loadReturnsQueue();
      setNotice(`Quarantined ${qty} returned unit(s) for QA inspection.`);
    });
  }

  function handleInspect(returnId: string, decision: 'APPROVED' | 'REJECTED') {
    if (!token || !canManageReturns) return;
    void run(async () => {
      const body = { decision };
      const idempotencyKey = getKey({ returnId, ...body });
      await apiRequest<PharmacyReturn>(`/pharmacy/returns/${returnId}/inspect`, token, {
        body,
        idempotencyKey,
      });
      dropKey({ returnId, ...body });
      await loadReturnsQueue();
      setNotice(`Return ${decision.toLowerCase()}.`);
    });
  }

  return (
    <PortalShell
      portal="medical"
      caption={MEDICAL_CAPTION}
      title="Returns QA"
      subtitle="Log patient drug returns into quarantine and record pharmacist QA inspection decisions."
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
              <h2>Quarantine return</h2>
              <span className="pill">QA HOLD</span>
            </div>
            <p className="muted">
              {canManageReturns
                ? 'Returned stock enters quarantine and cannot be sold until inspected.'
                : 'Quarantine return logging requires a pharmacist or admin role.'}
            </p>
            <form onSubmit={handleCreateReturn}>
              <label>
                Patient
                <select
                  name="patient_id"
                  value={patientId}
                  onChange={e => setPatientId(e.target.value)}
                  disabled={busy || !canManageReturns}
                  required
                >
                  {patients.length === 0 && <option value="">No patients loaded</option>}
                  {patients.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.uhid})
                    </option>
                  ))}
                </select>
              </label>
              <PaginationBar
                page={patientPage}
                label="patients"
                count={patients.length}
                busy={loadingMore}
                onLoadMore={() => void handleLoadMorePatients()}
              />
              <div className="field-row">
                <label>
                  Batch
                  <select
                    name="batch_id"
                    value={batchId}
                    onChange={e => setBatchId(e.target.value)}
                    disabled={busy || !canManageReturns}
                    required
                  >
                    {batches.length === 0 && <option value="">No batches loaded</option>}
                    {batches.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.sku} · {b.batch_no} (exp {shortIsoDate(b.expiry_date)})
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
                    disabled={busy || !canManageReturns}
                    required
                  />
                </label>
              </div>
              <label>
                Reason
                <input
                  name="reason"
                  type="text"
                  maxLength={240}
                  placeholder="Sealed strip returned by patient"
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  disabled={busy || !canManageReturns}
                  required
                />
              </label>
              <button type="submit" disabled={busy || !canManageReturns || !patientId || !batchId}>
                {busy ? 'Recording…' : 'Quarantine return'}
              </button>
            </form>
          </section>

          <section className="card">
            <div className="card-title">
              <h2>Return inspections</h2>
              <span className="pill">{canManageReturns ? `${returns.length} RECORDS` : 'RESTRICTED'}</span>
            </div>
            {!canManageReturns ? (
              <p className="empty">Return inspection queue is restricted to pharmacist and admin roles.</p>
            ) : returns.length === 0 ? (
              <p className="empty">No return quarantine records found.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Patient</th>
                      <th>Item / Batch</th>
                      <th>Qty</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th>Logged</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {returns.map(entry => (
                      <tr key={entry.id}>
                        <td>
                          {entry.patient_name} <span className="reference">({entry.uhid})</span>
                        </td>
                        <td>
                          {entry.sku} · {entry.batch_no}
                        </td>
                        <td>{entry.quantity}</td>
                        <td>{entry.reason}</td>
                        <td>{entry.status}</td>
                        <td>{formatIstTimestamp(entry.created_at)}</td>
                        <td>
                          {entry.status === 'QUARANTINED' ? (
                            <div style={{ display: 'flex', gap: '.4rem' }}>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleInspect(entry.id, 'APPROVED')}
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                className="secondary"
                                disabled={busy}
                                onClick={() => handleInspect(entry.id, 'REJECTED')}
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="muted">Inspected</span>
                          )}
                        </td>
                      </tr>
                    ))}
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
