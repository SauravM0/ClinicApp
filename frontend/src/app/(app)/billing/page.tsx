"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  CreditCard,
  Download,
  Lock,
  Plus,
  Printer,
  QrCode,
  ReceiptIndianRupee,
  RefreshCw,
} from "lucide-react";
import { apiClient, ApiClientError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { isActionBlockedOffline } from "@/lib/offline-queue";
import {
  formatBpsToPercent,
  formatIstDateTime,
  formatPaiseToINR,
  parseRupeesToPaise,
} from "@/lib/formatters";
import { ConflictModal, EmptyState, ErrorBanner, LoadingState } from "@/components/FeedbackStates";
import { PrintPreviewModal } from "@/components/PrintPreviewModal";
import type {
  BillingServiceItem,
  DoctorOption,
  InvoiceRecord,
  VisitSummary,
} from "@/lib/types";

export default function BillingGstTallyPage() {
  const { context, isOnline } = useAuth();
  const [services, setServices] = useState<BillingServiceItem[]>([]);
  const [visits, setVisits] = useState<VisitSummary[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [selectedInv, setSelectedInv] = useState<InvoiceRecord | null>(null);
  const [loading, setLoading] = useState(true);

  // Create Draft Invoice
  const [visitSearch, setVisitSearch] = useState("");
  const [visitId, setVisitId] = useState("");
  const [draftLines, setDraftLines] = useState<Array<{ code: string; quantity: number }>>([
    { code: "CONS_OPD", quantity: 1 },
  ]);

  // Cash & UPI Order
  const [cashRupees, setCashRupees] = useState("500.00");
  const [upiOrder, setUpiOrder] = useState<{
    provider_order_id: string;
    upi_uri: string;
    amount_paise: number;
    status: string;
  } | null>(null);

  // Doctor Payout (Sec 194J TDS)
  const [payoutDoctorId, setPayoutDoctorId] = useState("");
  const [payoutFeeRupees, setPayoutFeeRupees] = useState("500.00");

  // Tally Export (default IST date so midnight-05:30 IST matches server IST vouchers)
  const [tallyDate, setTallyDate] = useState(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())
  );

  const [conflictOpen, setConflictOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadBilling = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sRes, vRes, iRes, dRes] = await Promise.allSettled([
        apiClient.listBillingServices(),
        apiClient.listVisits(),
        apiClient.listInvoices(),
        apiClient.listDoctors(),
      ]);
      if (sRes.status === "fulfilled") {
        setServices(sRes.value);
        if (sRes.value[0] && draftLines.length === 0) {
          setDraftLines([{ code: sRes.value[0].code, quantity: 1 }]);
        }
      }
      if (vRes.status === "fulfilled") {
        setVisits(vRes.value);
        if (vRes.value[0] && !visitId) setVisitId(vRes.value[0].id);
      }
      if (iRes.status === "fulfilled") {
        setInvoices(iRes.value);
        if (selectedInv) {
          const refreshed = iRes.value.find((inv) => inv.id === selectedInv.id);
          if (refreshed) setSelectedInv(refreshed);
        }
      }
      if (dRes.status === "fulfilled") {
        setDoctors(dRes.value);
        if (dRes.value[0] && !payoutDoctorId) setPayoutDoctorId(dRes.value[0].id);
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [visitId, payoutDoctorId, selectedInv, draftLines.length]);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling, context?.branch_code]);

  async function handleCreateDraft(e: React.FormEvent) {
    e.preventDefault();
    if (!visitId) return;
    setError(null);
    try {
      const created = await apiClient.createInvoice({
        visit_id: visitId,
        lines: draftLines,
      });
      setSelectedInv(created);
      setCashRupees((created.total_paise / 100).toFixed(2));
      setNotice(
        `Draft invoice created (${formatPaiseToINR(created.total_paise)} incl. ${formatPaiseToINR(
          created.tax_paise
        )} GST).`
      );
      await loadBilling();
    } catch (err) {
      setError(err);
    }
  }

  async function handleFinalize() {
    const check = isActionBlockedOffline(isOnline, "FINALIZE_GST_INVOICE");
    if (check.blocked) {
      setError(new Error(check.message));
      return;
    }
    if (!selectedInv) return;
    setError(null);
    try {
      const fin = await apiClient.finalizeInvoice(selectedInv.id, {
        expected_version: selectedInv.version,
      });
      setSelectedInv(fin);
      setNotice(`Invoice finalized: ${fin.invoice_no || fin.id}`);
      await loadBilling();
    } catch (err) {
      if (err instanceof ApiClientError && err.isVersionConflict) {
        setConflictOpen(true);
      } else {
        setError(err);
      }
    }
  }

  async function handleCashPayment(e: React.FormEvent) {
    e.preventDefault();
    const check = isActionBlockedOffline(isOnline, "CAPTURE_PAYMENT");
    if (check.blocked) {
      setError(new Error(check.message));
      return;
    }
    if (!selectedInv) return;
    setError(null);
    try {
      await apiClient.recordCashPayment({
        invoice_id: selectedInv.id,
        amount_paise: parseRupeesToPaise(cashRupees),
      });
      setNotice(`Cash payment ${formatPaiseToINR(parseRupeesToPaise(cashRupees))} captured.`);
      await loadBilling();
    } catch (err) {
      setError(err);
    }
  }

  async function handleCreateUpiOrder() {
    if (!selectedInv) return;
    setError(null);
    try {
      const ord = await apiClient.createPaymentOrder({ invoice_id: selectedInv.id });
      setUpiOrder(ord);
      setNotice(
        `UPI sandbox order ${ord.provider_order_id} created (PENDING until signed webhook).`
      );
    } catch (err) {
      setError(err);
    }
  }

  async function handleExportTally() {
    setError(null);
    try {
      const xml = await apiClient.exportTallyXml(tallyDate);
      const blob = new Blob([xml], { type: "application/xml" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tally-${tallyDate}.xml`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(`Downloaded Tally XML for ${tallyDate}.`);
    } catch (err) {
      setError(err);
    }
  }

  async function handleDoctorPayout(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedInv || !payoutDoctorId) return;
    setError(null);
    try {
      await apiClient.createDoctorPayout({
        invoice_id: selectedInv.id,
        doctor_id: payoutDoctorId,
        base_fee_paise: parseRupeesToPaise(payoutFeeRupees),
        withholding_code: "TDS_194J_PRO",
      });
      setNotice("Doctor payout recorded with Sec 194J TDS withholding.");
    } catch (err) {
      setError(err);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Billing Counter, GST Invoices, UPI Orders & TallyPrime XML
          </h1>
          <p className="text-xs text-slate-600">
            Branch: <strong>{context?.branch ?? "—"}</strong> • Integer Paise • Server-Derived
            Effective GST
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={tallyDate}
            onChange={(e) => setTallyDate(e.target.value)}
            aria-label="Tally export date"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <button
            type="button"
            onClick={() => void handleExportTally()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export Tally XML
          </button>
          <button
            type="button"
            onClick={() => void loadBilling()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            disabled={!selectedInv}
            onClick={() => setPrintOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            Invoice PDF
          </button>
        </div>
      </div>

      {error ? <ErrorBanner error={error} onDismiss={() => setError(null)} /> : null}
      {notice ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-12">
        {/* Left: Create Draft + Invoice List */}
        <div className="space-y-5 xl:col-span-5">
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ReceiptIndianRupee className="h-4 w-4 text-teal-700" aria-hidden="true" />
                Create OPD Invoice (`POST /invoices`)
              </h2>
              <button
                type="button"
                onClick={() =>
                  setDraftLines((prev) => [
                    ...prev,
                    { code: services[0]?.code || "LAB_OPD", quantity: 1 },
                  ])
                }
                className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-semibold"
              >
                <Plus className="h-3 w-3" aria-hidden="true" /> Line
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateDraft(e)} className="space-y-2.5 text-xs">
              <input
                type="search"
                value={visitSearch}
                onChange={(e) => setVisitSearch(e.target.value)}
                placeholder="Filter visit by token, patient, UHID..."
                aria-label="Filter visits for invoice"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1"
              />
              <select
                aria-label="Visit for invoice"
                value={visitId}
                onChange={(e) => setVisitId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                {[...visits]
                  .sort((a, b) => b.token_no - a.token_no)
                  .filter((v) => {
                    const q = visitSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      String(v.token_no).includes(q) ||
                      (v.patient_name || "").toLowerCase().includes(q) ||
                      (v.uhid || "").toLowerCase().includes(q)
                    );
                  })
                  .slice(0, 100)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      Token #{v.token_no} — {v.patient_name || "Patient"} ({v.state})
                    </option>
                  ))}
              </select>

              {draftLines.map((ln, idx) => (
                <div key={idx} className="grid grid-cols-4 gap-2">
                  <select
                    aria-label="Service code"
                    value={ln.code}
                    onChange={(e) => {
                      const copy = [...draftLines];
                      copy[idx] = { ...copy[idx], code: e.target.value };
                      setDraftLines(copy);
                    }}
                    className="col-span-3 rounded border border-slate-300 px-2 py-1.5"
                  >
                    {services.map((s) => (
                      <option key={s.id} value={s.code}>
                        {s.code} — {s.description} ({formatPaiseToINR(s.default_price_paise)})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={ln.quantity}
                    onChange={(e) => {
                      const copy = [...draftLines];
                      copy[idx] = { ...copy[idx], quantity: Number(e.target.value) };
                      setDraftLines(copy);
                    }}
                    aria-label="Service quantity"
                    className="rounded border border-slate-300 px-2 py-1.5"
                  />
                </div>
              ))}

              <button
                type="submit"
                disabled={!visitId}
                className="w-full rounded-lg bg-teal-700 px-3 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                Compute Server GST & Save Draft
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Branch Invoices (`GET /invoices`)
            </h2>
            {loading ? (
              <LoadingState label="Loading invoices..." />
            ) : invoices.length === 0 ? (
              <EmptyState
                title="No invoices yet"
                description="Create an OPD invoice above or generate an IPD bill from the Wards page."
              />
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {invoices.map((inv) => (
                  <button
                    key={inv.id}
                    type="button"
                    onClick={() => {
                      setSelectedInv(inv);
                      const due = Math.max(0, inv.total_paise - inv.paid_paise);
                      setCashRupees((due / 100).toFixed(2));
                    }}
                    className={`w-full rounded-lg border p-2.5 text-left text-xs ${
                      selectedInv?.id === inv.id
                        ? "border-teal-600 bg-teal-50/50"
                        : "border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-900">
                        {inv.invoice_no || `DRAFT (${inv.id.slice(0, 8)})`}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px]">
                        {inv.status}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-700">
                      {inv.patient_name || "Patient"} • Total {formatPaiseToINR(inv.total_paise)} •
                      Paid {formatPaiseToINR(inv.paid_paise)}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right: Selected Invoice Payment, UPI Sandbox & Payout */}
        <div className="space-y-5 xl:col-span-7">
          {selectedInv ? (
            <>
              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs text-slate-500">
                      {selectedInv.invoice_no || "DRAFT"} • Type: {selectedInv.invoice_type} • v
                      {selectedInv.version}
                    </p>
                    <h2 className="text-base font-bold text-slate-900">
                      {selectedInv.status} — {formatPaiseToINR(selectedInv.total_paise)}
                    </h2>
                  </div>
                  {selectedInv.status === "DRAFT" ? (
                    <button
                      type="button"
                      onClick={() => void handleFinalize()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      Finalize Invoice (Assign Sequence)
                    </button>
                  ) : null}
                </div>

                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-[11px] text-slate-500">Subtotal</p>
                    <p className="font-mono text-sm font-bold">
                      {formatPaiseToINR(selectedInv.subtotal_paise)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-[11px] text-slate-500">Server GST</p>
                    <p className="font-mono text-sm font-bold">
                      {formatPaiseToINR(selectedInv.tax_paise)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                    <p className="text-[11px] text-emerald-800">Paid</p>
                    <p className="font-mono text-sm font-bold text-emerald-950">
                      {formatPaiseToINR(selectedInv.paid_paise)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-teal-200 bg-teal-50 p-3">
                    <p className="text-[11px] text-teal-800">Balance Due</p>
                    <p className="font-mono text-sm font-bold text-teal-950">
                      {formatPaiseToINR(
                        Math.max(0, selectedInv.total_paise - selectedInv.paid_paise)
                      )}
                    </p>
                  </div>
                </div>

                <form
                  onSubmit={(e) => void handleCashPayment(e)}
                  className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs"
                >
                  <input
                    type="text"
                    required
                    value={cashRupees}
                    onChange={(e) => setCashRupees(e.target.value)}
                    aria-label="Cash amount INR"
                    className="w-32 rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800"
                  >
                    <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                    Record Cash Payment
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateUpiOrder()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                    Create UPI Sandbox Order
                  </button>
                </form>

                {upiOrder ? (
                  <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-950 space-y-1">
                    <p className="font-semibold">
                      UPI Sandbox Order: <code>{upiOrder.provider_order_id}</code> (
                      {upiOrder.status})
                    </p>
                    <p className="break-all font-mono text-[10px]">{upiOrder.upi_uri}</p>
                    <p className="text-[11px] text-sky-800">
                      Pending until signed provider webhook (`POST /payments/webhook`) arrives.
                    </p>
                  </div>
                ) : null}
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  Doctor Revenue Share & Sec 194J TDS Payout (`POST /ipd/doctor-payouts`)
                </h2>
                <form onSubmit={(e) => void handleDoctorPayout(e)} className="grid gap-2 text-xs sm:grid-cols-3">
                  <select
                    aria-label="Payout doctor"
                    value={payoutDoctorId}
                    onChange={(e) => setPayoutDoctorId(e.target.value)}
                    className="rounded border border-slate-300 px-2 py-1.5"
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.display_name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={payoutFeeRupees}
                    onChange={(e) => setPayoutFeeRupees(e.target.value)}
                    placeholder="Base Fee INR"
                    className="rounded border border-slate-300 px-2 py-1.5"
                  />
                  <button
                    type="submit"
                    className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white"
                  >
                    Record Payout (10% TDS)
                  </button>
                </form>
              </section>
            </>
          ) : (
            <EmptyState
              title="Select or create an invoice"
              description="Create an invoice from a visit on the left or pick an existing invoice to collect cash/UPI payments."
            />
          )}
        </div>
      </div>

      <ConflictModal
        open={conflictOpen}
        description="Invoice version changed on server (409). Reloading latest invoice state."
        onClose={() => setConflictOpen(false)}
        onReloadLatest={() => {
          setConflictOpen(false);
          void loadBilling();
        }}
      />

      <PrintPreviewModal
        open={printOpen}
        title="GST Healthcare Tax Invoice (A4)"
        onClose={() => setPrintOpen(false)}
      >
        {selectedInv ? (
          <div className="space-y-4 text-xs">
            <div className="flex justify-between border-b-2 border-slate-900 pb-3">
              <div>
                <h2 className="text-lg font-bold">
                  {context?.clinic ?? "Clinic"} — {context?.branch ?? "Branch"}
                </h2>
                <p className="text-slate-600">GST Tax Invoice / Bill of Supply</p>
              </div>
              <div className="text-right font-mono">
                <p className="font-bold">{selectedInv.invoice_no || "DRAFT"}</p>
                <p>IST: {formatIstDateTime(selectedInv.finalized_at || selectedInv.created_at)}</p>
                <p>Status: {selectedInv.status}</p>
              </div>
            </div>
            <p>
              <strong>Patient:</strong> {selectedInv.patient_name || "—"} (
              {selectedInv.uhid || "—"})
            </p>
            {(selectedInv.lines ?? []).length > 0 ? (
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-slate-300 text-left">
                    <th className="py-1.5">Description</th>
                    <th className="py-1.5">SAC/HSN</th>
                    <th className="py-1.5">Qty</th>
                    <th className="py-1.5">GST</th>
                    <th className="py-1.5">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {selectedInv.lines!.map((ln) => (
                    <tr key={ln.id}>
                      <td className="py-1.5">{ln.description}</td>
                      <td className="py-1.5 font-mono">{ln.sac_hsn}</td>
                      <td className="py-1.5">{ln.quantity}</td>
                      <td className="py-1.5 font-mono">
                        {formatPaiseToINR(ln.tax_paise)} ({formatBpsToPercent(ln.tax_rate_bps)})
                      </td>
                      <td className="py-1.5 font-mono">{formatPaiseToINR(ln.total_paise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <div className="border-t border-slate-300 pt-3 text-right font-mono">
              <p>Subtotal: {formatPaiseToINR(selectedInv.subtotal_paise)}</p>
              <p>Tax (GST): {formatPaiseToINR(selectedInv.tax_paise)}</p>
              <p className="text-sm font-bold">Total: {formatPaiseToINR(selectedInv.total_paise)}</p>
              <p className="text-emerald-800">Paid: {formatPaiseToINR(selectedInv.paid_paise)}</p>
            </div>
          </div>
        ) : null}
      </PrintPreviewModal>
    </div>
  );
}
