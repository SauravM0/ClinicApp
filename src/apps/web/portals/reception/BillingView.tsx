'use client';

import { toDataURL } from 'qrcode';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, downloadApiBlob, rupees } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { canSettleClaim, parseRupeesToPaise } from '../../shared/ipd-workflows';
import { appendUniqueById, type ListPageMetadata } from '../../shared/list-pagination';
import { PaginationBar } from '../../shared/PaginationBar';
import { PortalShell } from '../../shared/PortalShell';
import { StatusPill } from '../../shared/StatusPill';
import type {
  Invoice,
  IpdAdmission,
  PaymentOrder,
  Service,
  TpaClaim,
  Visit,
} from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  RECEPTION_DEFAULT_EMAIL,
  RECEPTION_NAV,
  todayIstDate,
} from './ReceptionNav';

type ClaimUse = 'preauthorization' | 'claim';
type AdjudicationDecision = 'PREAUTH_APPROVED' | 'QUERY' | 'APPROVED' | 'PARTIAL' | 'REJECTED';

interface AdjudicateDraft {
  decision: AdjudicationDecision;
  approved: string;
  copay: string;
  disallowed: string;
  notes: string;
}

interface SettleDraft {
  utrNo: string;
  netSettled: string;
  tds194j: string;
}

interface UpiQrState {
  invoiceId: string;
  upiUri: string;
  dataUrl: string;
  amountPaise: number;
}

const DEFAULT_ADJUDICATE_DRAFT: AdjudicateDraft = {
  decision: 'APPROVED',
  approved: '0.00',
  copay: '0.00',
  disallowed: '0.00',
  notes: '',
};

const DEFAULT_SETTLE_DRAFT: SettleDraft = {
  utrNo: '',
  netSettled: '0.00',
  tds194j: '0.00',
};

export function BillingView() {
  const { token, moduleEnabled } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();
  const ipdEnabled = moduleEnabled('IPD');

  const [visits, setVisits] = useState<Visit[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoicesPage, setInvoicesPage] = useState<ListPageMetadata | undefined>(undefined);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');

  const [visitId, setVisitId] = useState('');
  const [serviceCode, setServiceCode] = useState('');
  const [quantity, setQuantity] = useState('1');

  const [cashAmount, setCashAmount] = useState('');
  const [upiQr, setUpiQr] = useState<UpiQrState | null>(null);
  const [tallyDate, setTallyDate] = useState(todayIstDate);
  const [selectedLines, setSelectedLines] = useState<{ id: string; service_code: string; description: string; sac_hsn: string; quantity: number; unit_price_paise: number; tax_rate_bps: number; line_subtotal_paise: number; line_tax_paise: number; line_total_paise: number }[]>([]);

  const [admissions, setAdmissions] = useState<IpdAdmission[]>([]);
  const [selectedAdmissionId, setSelectedAdmissionId] = useState('');
  const [claims, setClaims] = useState<TpaClaim[]>([]);
  const [claimsNote, setClaimsNote] = useState('');

  const [insurerName, setInsurerName] = useState('');
  const [policyNo, setPolicyNo] = useState('');
  const [claimUse, setClaimUse] = useState<ClaimUse>('preauthorization');
  const [claimedRupees, setClaimedRupees] = useState('');

  const [adjudicateDrafts, setAdjudicateDrafts] = useState<Record<string, AdjudicateDraft>>({});
  const [settleDrafts, setSettleDrafts] = useState<Record<string, SettleDraft>>({});

  const loadInvoices = useCallback(
    async (offset = 0, append = false) => {
      if (!token) return;
      let meta: ListPageMetadata | undefined;
      const items = await apiRequest<Invoice[]>(
        `/invoices?limit=100&offset=${offset}`,
        token,
        {
          onPage: nextMeta => {
            meta = nextMeta;
          },
        },
      );
      setInvoicesPage(meta);
      setInvoices(prev => {
        const next = append ? appendUniqueById(prev, items) : items;
        if (next.length > 0) {
          setSelectedInvoiceId(cur => (cur && next.some(inv => inv.id === cur) ? cur : next[0].id));
        }
        return next;
      });
    },
    [token],
  );

  const loadAdmissions = useCallback(async () => {
    if (!token || !ipdEnabled) {
      setAdmissions([]);
      return;
    }
    const rows = await apiRequest<IpdAdmission[]>('/ipd/admissions', token).catch(() => [] as IpdAdmission[]);
    setAdmissions(rows);
    if (rows.length > 0) {
      setSelectedAdmissionId(cur => (cur && rows.some(a => a.id === cur) ? cur : rows[0].id));
    }
  }, [token, ipdEnabled]);

  const loadClaims = useCallback(
    async (admissionId: string) => {
      if (!token || !ipdEnabled || !admissionId) {
        setClaims([]);
        setClaimsNote('');
        return;
      }
      try {
        const rows = await apiRequest<TpaClaim[]>(`/ipd/admissions/${admissionId}/claims`, token);
        setClaims(rows);
        setClaimsNote('');
      } catch (e) {
        setClaims([]);
        setClaimsNote(e instanceof Error ? e.message : 'Unable to load claims');
      }
    },
    [token, ipdEnabled],
  );

  useEffect(() => {
    if (!token) return;
    void Promise.all([
      apiRequest<Visit[]>('/visits?limit=200&offset=0', token),
      apiRequest<Service[]>('/billing/services', token),
      loadInvoices(0, false),
      loadAdmissions(),
    ])
      .then(([visitRows, serviceRows]) => {
        setVisits(visitRows);
        setServices(serviceRows);
        if (visitRows.length > 0) setVisitId(prev => prev || visitRows[0].id);
        if (serviceRows.length > 0) setServiceCode(prev => prev || serviceRows[0].code);
      })
      .catch(e => {
        setError(e instanceof Error ? e.message : 'Failed to load billing workspace');
      });
  }, [token, loadInvoices, loadAdmissions, setError]);

  useEffect(() => {
    if (!ipdEnabled || !selectedAdmissionId) return;
    void loadClaims(selectedAdmissionId);
  }, [ipdEnabled, selectedAdmissionId, loadClaims]);

  const selectedInvoice = invoices.find(inv => inv.id === selectedInvoiceId) ?? null;
  const selectedAdmission = admissions.find(adm => adm.id === selectedAdmissionId) ?? null;

  useEffect(() => {
    if (!token || !selectedInvoiceId) {
      setSelectedLines([]);
      return;
    }
    apiRequest<{ lines?: typeof selectedLines }>(`/invoices/${selectedInvoiceId}`, token)
      .then(detail => setSelectedLines(Array.isArray(detail.lines) ? detail.lines : []))
      .catch(() => setSelectedLines([]));
  }, [token, selectedInvoiceId, invoices]);

  function handleCreateInvoice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      if (!visitId || !serviceCode) throw new Error('Select a visit and a service.');
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
        throw new Error('Quantity must be an integer between 1 and 1000.');
      }
      const body = { visit_id: visitId, lines: [{ code: serviceCode, quantity: qty }] };
      const created = await apiRequest<Invoice>('/invoices', token, {
        body,
        idempotencyKey: getKey(body),
      });
      dropKey(body);
      setSelectedInvoiceId(created.id);
      await loadInvoices(0, false);
      setNotice('Invoice draft created.');
    });
  }

  function handleFinalizeSelected() {
    if (!selectedInvoice) return;
    void run(async () => {
      const body = { expected_version: selectedInvoice.version };
      const updated = await apiRequest<Invoice>(`/invoices/${selectedInvoice.id}/finalize`, token, {
        body,
        idempotencyKey: getKey({ invoiceId: selectedInvoice.id, ...body }),
      });
      dropKey({ invoiceId: selectedInvoice.id, ...body });
      await Promise.all([loadInvoices(0, false), loadAdmissions()]);
      setNotice(`Finalized ${updated.invoice_no ?? 'invoice'}.`);
    });
  }

  function handleRecordCash(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedInvoice) return;
    void run(async () => {
      const amountPaise = parseRupeesToPaise(cashAmount);
      if (amountPaise <= 0) throw new Error('Cash amount must be greater than zero.');
      const body = { invoice_id: selectedInvoice.id, amount_paise: amountPaise };
      await apiRequest('/payments/cash', token, {
        body,
        idempotencyKey: getKey(body),
      });
      dropKey(body);
      setCashAmount('');
      await Promise.all([loadInvoices(0, false), loadAdmissions()]);
      setNotice(`Cash payment recorded · ${rupees(amountPaise)}.`);
    });
  }

  function handleCreateUpiQr() {
    if (!selectedInvoice) return;
    void run(async () => {
      const body = { invoice_id: selectedInvoice.id };
      const order = await apiRequest<PaymentOrder>('/payments/orders', token, {
        body,
        idempotencyKey: getKey(body),
      });
      dropKey(body);
      const dataUrl = await toDataURL(order.upi_uri, { width: 220, margin: 1 });
      setUpiQr({
        invoiceId: selectedInvoice.id,
        upiUri: order.upi_uri,
        dataUrl,
        amountPaise: order.amount_paise,
      });
      setNotice(`Sandbox UPI QR created · ${rupees(order.amount_paise)}.`);
    });
  }

  function handleTallyExport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      if (!tallyDate) throw new Error('Select a date for Tally XML export.');
      await downloadApiBlob(
        `/exports/tally?date=${encodeURIComponent(tallyDate)}`,
        token,
        `tally-${tallyDate}.xml`,
      );
      setNotice(`Downloaded Tally XML for ${tallyDate}.`);
    });
  }

  function handleGenerateIpdBill(mode: 'PROVISIONAL' | 'FINAL') {
    if (!selectedAdmission) return;
    void run(async () => {
      const body = { mode };
      const inv = await apiRequest<Invoice>(`/ipd/admissions/${selectedAdmission.id}/bill`, token, {
        body,
        idempotencyKey: getKey({ admissionId: selectedAdmission.id, ...body }),
      });
      dropKey({ admissionId: selectedAdmission.id, ...body });
      setSelectedInvoiceId(inv.id);
      await loadInvoices(0, false);
      setNotice(
        mode === 'PROVISIONAL'
          ? `Provisional IPD invoice generated · ${rupees(inv.total_paise)}.`
          : `Final IPD draft invoice generated · ${rupees(inv.total_paise)}.`,
      );
    });
  }

  function handleSubmitClaim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedAdmission) return;
    void run(async () => {
      const trimmedInsurer = insurerName.trim();
      const trimmedPolicy = policyNo.trim();
      if (!trimmedInsurer || !trimmedPolicy) throw new Error('Insurer name and policy number are required.');
      const trimmedClaimed = claimedRupees.trim();
      const body: Record<string, unknown> = {
        insurer_name: trimmedInsurer,
        policy_no: trimmedPolicy,
        claim_use: claimUse,
        ...(trimmedClaimed ? { claimed_paise: parseRupeesToPaise(trimmedClaimed) } : {}),
      };
      await apiRequest<TpaClaim>(`/ipd/admissions/${selectedAdmission.id}/tpa-submit`, token, {
        body,
        idempotencyKey: getKey({ admissionId: selectedAdmission.id, ...body }),
      });
      dropKey({ admissionId: selectedAdmission.id, ...body });
      setInsurerName('');
      setPolicyNo('');
      setClaimedRupees('');
      await Promise.all([loadClaims(selectedAdmission.id), loadAdmissions()]);
      setNotice('Claim bundle prepared. No external payer gateway was contacted.');
    });
  }

  function getAdjDraft(claimId: string): AdjudicateDraft {
    return adjudicateDrafts[claimId] ?? DEFAULT_ADJUDICATE_DRAFT;
  }

  function patchAdjDraft(claimId: string, patch: Partial<AdjudicateDraft>) {
    setAdjudicateDrafts(prev => ({
      ...prev,
      [claimId]: { ...(prev[claimId] ?? DEFAULT_ADJUDICATE_DRAFT), ...patch },
    }));
  }

  function getSettleDraft(claimId: string): SettleDraft {
    return settleDrafts[claimId] ?? DEFAULT_SETTLE_DRAFT;
  }

  function patchSettleDraft(claimId: string, patch: Partial<SettleDraft>) {
    setSettleDrafts(prev => ({
      ...prev,
      [claimId]: { ...(prev[claimId] ?? DEFAULT_SETTLE_DRAFT), ...patch },
    }));
  }

  function handleAdjudicateClaim(event: FormEvent<HTMLFormElement>, claim: TpaClaim) {
    event.preventDefault();
    void run(async () => {
      const draft = getAdjDraft(claim.id);
      const body: Record<string, unknown> = {
        decision: draft.decision,
        approved_paise: parseRupeesToPaise(draft.approved),
        copay_paise: parseRupeesToPaise(draft.copay),
        disallowed_paise: parseRupeesToPaise(draft.disallowed),
        ...(draft.notes.trim()
          ? draft.decision === 'QUERY'
            ? { query_text: draft.notes.trim() }
            : { disposition: draft.notes.trim() }
          : {}),
      };
      const updated = await apiRequest<TpaClaim>(`/ipd/claims/${claim.id}/adjudicate`, token, {
        body,
        idempotencyKey: getKey({ claimId: claim.id, ...body }),
      });
      dropKey({ claimId: claim.id, ...body });
      if (selectedAdmission) await loadClaims(selectedAdmission.id);
      setNotice(`Claim adjudication recorded (${updated.status}).`);
    });
  }

  function handleSettleClaim(event: FormEvent<HTMLFormElement>, claim: TpaClaim) {
    event.preventDefault();
    void run(async () => {
      const draft = getSettleDraft(claim.id);
      const utrNo = draft.utrNo.trim();
      if (utrNo.length < 3) throw new Error('Enter a UTR / settlement reference (at least 3 characters).');
      const body = {
        utr_no: utrNo,
        net_settled_paise: parseRupeesToPaise(draft.netSettled),
        tds_194j_paise: parseRupeesToPaise(draft.tds194j),
      };
      await apiRequest(`/ipd/claims/${claim.id}/settle`, token, {
        body,
        idempotencyKey: getKey({ claimId: claim.id, ...body }),
      });
      dropKey({ claimId: claim.id, ...body });
      if (selectedAdmission) await loadClaims(selectedAdmission.id);
      await Promise.all([loadInvoices(0, false), loadAdmissions()]);
      setNotice(`Insurer settlement recorded · UTR ${utrNo}.`);
    });
  }

  return (
    <PortalShell
      portal="reception"
      caption="RECEPTION & DESK"
      title="Billing, UPI & Claims"
      subtitle="Create GST invoices, collect cash or sandbox UPI QR payments, export Tally XML, and manage IPD TPA/NHCX claims."
      nav={RECEPTION_NAV}
      defaultEmail={RECEPTION_DEFAULT_EMAIL}
      error={error}
      notice={notice}
    >
      <div className="forms-grid">
        <section className="card">
          <div className="card-title">
            <h2>Create draft invoice</h2>
            <span className="pill">OPD GST</span>
          </div>
          <p className="muted">Build a draft OPD invoice from today&apos;s visits and active tariff catalog.</p>
          <form onSubmit={handleCreateInvoice}>
            <label>
              Visit
              <select
                name="visit"
                value={visitId}
                onChange={e => setVisitId(e.target.value)}
                required
              >
                <option value="">Select visit…</option>
                {visits.map(v => (
                  <option key={v.id} value={v.id}>
                    Token #{v.token_no} · {v.patient_name} ({v.uhid})
                  </option>
                ))}
              </select>
            </label>
            <div className="field-row">
              <label>
                Service
                <select
                  name="service"
                  value={serviceCode}
                  onChange={e => setServiceCode(e.target.value)}
                  required
                >
                  <option value="">Select service…</option>
                  {services.map(s => (
                    <option key={s.code} value={s.code}>
                      {s.code} — {s.description} ({rupees(s.default_price_paise)})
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
                  max={1000}
                  value={quantity}
                  onChange={e => setQuantity(e.target.value)}
                  required
                />
              </label>
            </div>
            <button type="submit" disabled={busy}>
              Create draft invoice
            </button>
          </form>
        </section>

        <section className="card">
          <div className="card-title">
            <h2>Collect payment</h2>
            <span className="pill">{selectedInvoice ? selectedInvoice.status : 'NO SELECTION'}</span>
          </div>
          {!selectedInvoice ? (
            <p className="empty">Select an invoice from the list below to finalize or collect payment.</p>
          ) : (
            <div>
              <p className="muted">
                <strong>{selectedInvoice.invoice_no ?? 'DRAFT'}</strong> · {selectedInvoice.patient_name} (
                {selectedInvoice.uhid}) · Total {rupees(selectedInvoice.total_paise)} · Paid{' '}
                {rupees(selectedInvoice.paid_paise)} · Balance{' '}
                {rupees(Math.max(0, selectedInvoice.total_paise - selectedInvoice.paid_paise))}
              </p>
              <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                <button
                  type="button"
                  disabled={busy || selectedInvoice.status !== 'DRAFT'}
                  onClick={handleFinalizeSelected}
                >
                  Finalize selected draft
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={
                    busy ||
                    !['FINALIZED', 'PARTIALLY_PAID'].includes(selectedInvoice.status) ||
                    selectedInvoice.total_paise <= selectedInvoice.paid_paise
                  }
                  onClick={handleCreateUpiQr}
                >
                  Create UPI QR
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    void run(async () => {
                      await downloadApiBlob(
                        `/invoices/${selectedInvoice.id}/pdf`,
                        token,
                        `${selectedInvoice.invoice_no ?? selectedInvoice.id}.pdf`,
                      );
                      setNotice('Downloaded GST tax invoice PDF.');
                    });
                  }}
                >
                  Download GST PDF
                </button>
              </div>
              {selectedLines.length > 0 && (
                <div className="table-wrap" style={{ marginBottom: '0.85rem' }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>SAC/HSN</th>
                        <th>Qty</th>
                        <th>Taxable</th>
                        <th>GST</th>
                        <th>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedLines.map(line => (
                        <tr key={line.id}>
                          <td>{line.description}</td>
                          <td className="reference">{line.sac_hsn}</td>
                          <td>{line.quantity}</td>
                          <td>{rupees(line.line_subtotal_paise)}</td>
                          <td>{rupees(line.line_tax_paise)} ({(line.tax_rate_bps / 100).toFixed(0)}%)</td>
                          <td>{rupees(line.line_total_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <form onSubmit={handleRecordCash}>
                <div className="field-row">
                  <label>
                    Cash amount (₹)
                    <input
                      name="cash"
                      value={cashAmount}
                      onChange={e => setCashAmount(e.target.value)}
                      placeholder="200.00"
                      required
                    />
                  </label>
                  <div style={{ alignSelf: 'end' }}>
                    <button
                      type="submit"
                      disabled={busy || !['FINALIZED', 'PARTIALLY_PAID'].includes(selectedInvoice.status)}
                    >
                      Record cash
                    </button>
                  </div>
                </div>
              </form>
              {upiQr && upiQr.invoiceId === selectedInvoice.id && (
                <div className="upi-qr">
                  <img src={upiQr.dataUrl} alt="Sandbox UPI QR" width={220} height={220} />
                  <strong>{rupees(upiQr.amountPaise)}</strong>
                  <p className="reference">{upiQr.upiUri}</p>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <section className="card bookings">
        <div className="card-title">
          <h2>Invoices</h2>
          <span className="pill">{invoicesPage?.total ?? invoices.length}</span>
        </div>
        {invoices.length === 0 ? (
          <p className="empty">No invoices created yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Select</th>
                  <th>Invoice #</th>
                  <th>Type</th>
                  <th>Patient</th>
                  <th>Status</th>
                  <th>Total</th>
                  <th>Paid</th>
                  <th>Balance</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map(inv => {
                  const balance = Math.max(0, inv.total_paise - inv.paid_paise);
                  return (
                    <tr key={inv.id}>
                      <td>
                        <input
                          type="radio"
                          name="selectedInvoice"
                          aria-label={`Select invoice ${inv.invoice_no ?? inv.id}`}
                          checked={inv.id === selectedInvoiceId}
                          onChange={() => setSelectedInvoiceId(inv.id)}
                        />
                      </td>
                      <td className="reference">{inv.invoice_no ?? 'DRAFT'}</td>
                      <td>{inv.invoice_type ?? 'OPD'}</td>
                      <td>
                        {inv.patient_name} <span className="muted">({inv.uhid})</span>
                      </td>
                      <td>
                        <StatusPill value={inv.status} />
                      </td>
                      <td>{rupees(inv.total_paise)}</td>
                      <td>{rupees(inv.paid_paise)}</td>
                      <td>{rupees(balance)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <PaginationBar
          page={invoicesPage}
          label="invoices"
          count={invoices.length}
          busy={busy}
          onLoadMore={() => {
            void run(async () => {
              await loadInvoices(invoices.length, true);
            });
          }}
        />
      </section>

      <section className="card bookings">
        <div className="card-title">
          <h2>TallyPrime XML export</h2>
          <span className="pill">ACCOUNTING</span>
        </div>
        <p className="muted">Download consolidated GST sales &amp; receipt XML vouchers for the selected date.</p>
        <form onSubmit={handleTallyExport}>
          <div className="field-row">
            <label>
              Export date
              <input
                name="tally_date"
                type="date"
                value={tallyDate}
                onChange={e => setTallyDate(e.target.value)}
                required
              />
            </label>
            <div style={{ alignSelf: 'end' }}>
              <button type="submit" disabled={busy}>
                Download consolidated XML
              </button>
            </div>
          </div>
        </form>
      </section>

      {ipdEnabled && (
        <section className="card bookings">
          <div className="card-title">
            <h2>IPD Admission Billing &amp; TPA/NHCX Claims</h2>
            <span className="pill">IPD &amp; NHCX</span>
          </div>
          <p className="muted">
            Generate provisional or final IPD bills and manage local FHIR Claim/ClaimResponse bundles (no live NHCX gateway connected).
          </p>
          {admissions.length === 0 ? (
            <p className="empty">No IPD admissions available.</p>
          ) : (
            <div>
              <div className="field-row" style={{ marginBottom: '1rem' }}>
                <label>
                  Admission
                  <select
                    name="admission_id"
                    value={selectedAdmissionId}
                    onChange={e => setSelectedAdmissionId(e.target.value)}
                  >
                    {admissions.map(adm => (
                      <option key={adm.id} value={adm.id}>
                        {adm.patient_name} ({adm.uhid}) · {adm.ward_code}/{adm.bed_code} · {adm.status}
                      </option>
                    ))}
                  </select>
                </label>
                <div style={{ display: 'flex', gap: '0.6rem', alignSelf: 'end', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy || !selectedAdmission || ['CANCELLED', 'DISCHARGED'].includes(selectedAdmission.status)}
                    onClick={() => handleGenerateIpdBill('PROVISIONAL')}
                  >
                    Generate Provisional Bill
                  </button>
                  <button
                    type="button"
                    disabled={busy || !selectedAdmission || ['CANCELLED', 'DISCHARGED'].includes(selectedAdmission.status)}
                    onClick={() => handleGenerateIpdBill('FINAL')}
                  >
                    Generate Final Bill
                  </button>
                </div>
              </div>

              {selectedAdmission && (
                <div className="forms-grid">
                  <div className="card">
                    <div className="card-title">
                      <h3>Prepare claim bundle</h3>
                      <span className="pill">{selectedAdmission.status}</span>
                    </div>
                    <form onSubmit={handleSubmitClaim}>
                      <label>
                        Insurer / TPA name
                        <input
                          name="insurer_name"
                          value={insurerName}
                          onChange={e => setInsurerName(e.target.value)}
                          placeholder="Synthetic Payer TPA"
                          required
                        />
                      </label>
                      <div className="field-row">
                        <label>
                          Policy number
                          <input
                            name="policy_no"
                            value={policyNo}
                            onChange={e => setPolicyNo(e.target.value)}
                            placeholder="POL-2026-001"
                            required
                          />
                        </label>
                        <label>
                          Claim use
                          <select
                            name="claim_use"
                            value={claimUse}
                            onChange={e => setClaimUse(e.target.value as ClaimUse)}
                          >
                            <option value="preauthorization">preauthorization</option>
                            <option value="claim">claim</option>
                          </select>
                        </label>
                      </div>
                      <label>
                        Claimed amount (₹) <span>(optional; defaults to finalized IPD bill)</span>
                        <input
                          name="claimed_rupees"
                          value={claimedRupees}
                          onChange={e => setClaimedRupees(e.target.value)}
                          placeholder="Leave blank for full bill"
                        />
                      </label>
                      <button type="submit" disabled={busy}>
                        Prepare claim bundle
                      </button>
                    </form>
                  </div>

                  <div className="card">
                    <div className="card-title">
                      <h3>Insurer claims · {selectedAdmission.patient_name}</h3>
                      <span className="pill">{claims.length}</span>
                    </div>
                    {claimsNote && <p className="muted">{claimsNote}</p>}
                    {claims.length === 0 ? (
                      <p className="empty">No TPA/NHCX claims recorded for this admission.</p>
                    ) : (
                      <div style={{ display: 'grid', gap: '1rem' }}>
                        {claims.map(claim => {
                          const adj = getAdjDraft(claim.id);
                          const settle = getSettleDraft(claim.id);
                          const canAdjudicate = ['SUBMITTED', 'PREAUTH_APPROVED', 'QUERY'].includes(claim.status);
                          return (
                            <article key={claim.id} className="card">
                              <div className="card-title">
                                <strong>
                                  {claim.insurer_name} · {claim.policy_no}
                                </strong>
                                <span className="pill">{claim.status}</span>
                              </div>
                              <p className="muted">
                                Use: {claim.claim_use} · Claimed {rupees(claim.claimed_paise)}
                                {claim.approved_paise !== null ? ` · Approved ${rupees(claim.approved_paise)}` : ''}
                                {claim.copay_paise !== null ? ` · Copay ${rupees(claim.copay_paise)}` : ''}
                                {claim.disallowed_paise !== null ? ` · Disallowed ${rupees(claim.disallowed_paise)}` : ''}
                              </p>
                              {claim.status === 'SETTLED' && (
                                <p className="notice">
                                  Settled · UTR {claim.utr_no ?? '—'} · Net {rupees(claim.net_settled_paise ?? 0)} · TDS{' '}
                                  {rupees(claim.tds_194j_paise ?? 0)}
                                </p>
                              )}
                              {canAdjudicate && (
                                <form onSubmit={e => handleAdjudicateClaim(e, claim)}>
                                  <div className="field-row">
                                    <label>
                                      Decision
                                      <select
                                        value={adj.decision}
                                        onChange={e =>
                                          patchAdjDraft(claim.id, {
                                            decision: e.target.value as AdjudicationDecision,
                                          })
                                        }
                                      >
                                        <option value="APPROVED">APPROVED</option>
                                        <option value="PARTIAL">PARTIAL</option>
                                        <option value="PREAUTH_APPROVED">PREAUTH_APPROVED</option>
                                        <option value="QUERY">QUERY</option>
                                        <option value="REJECTED">REJECTED</option>
                                      </select>
                                    </label>
                                    <label>
                                      Approved (₹)
                                      <input
                                        value={adj.approved}
                                        onChange={e => patchAdjDraft(claim.id, { approved: e.target.value })}
                                        required
                                      />
                                    </label>
                                  </div>
                                  <div className="field-row">
                                    <label>
                                      Copay (₹)
                                      <input
                                        value={adj.copay}
                                        onChange={e => patchAdjDraft(claim.id, { copay: e.target.value })}
                                        required
                                      />
                                    </label>
                                    <label>
                                      Disallowed (₹)
                                      <input
                                        value={adj.disallowed}
                                        onChange={e => patchAdjDraft(claim.id, { disallowed: e.target.value })}
                                        required
                                      />
                                    </label>
                                  </div>
                                  <label>
                                    Disposition / query note <span>(optional)</span>
                                    <input
                                      value={adj.notes}
                                      onChange={e => patchAdjDraft(claim.id, { notes: e.target.value })}
                                      placeholder="Payer remarks"
                                    />
                                  </label>
                                  <button type="submit" disabled={busy}>
                                    Record adjudication
                                  </button>
                                </form>
                              )}
                              {canSettleClaim(claim.status) && (
                                <form onSubmit={e => handleSettleClaim(e, claim)} style={{ marginTop: '1rem' }}>
                                  <div className="field-row">
                                    <label>
                                      UTR / settlement reference
                                      <input
                                        value={settle.utrNo}
                                        onChange={e => patchSettleDraft(claim.id, { utrNo: e.target.value })}
                                        placeholder="UTR-SYN-001"
                                        required
                                      />
                                    </label>
                                    <label>
                                      Net received (₹)
                                      <input
                                        value={settle.netSettled}
                                        onChange={e => patchSettleDraft(claim.id, { netSettled: e.target.value })}
                                        required
                                      />
                                    </label>
                                  </div>
                                  <label>
                                    TDS 194J (₹)
                                    <input
                                      value={settle.tds194j}
                                      onChange={e => patchSettleDraft(claim.id, { tds194j: e.target.value })}
                                      required
                                    />
                                  </label>
                                  <button type="submit" disabled={busy}>
                                    Record insurer settlement
                                  </button>
                                </form>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </PortalShell>
  );
}
