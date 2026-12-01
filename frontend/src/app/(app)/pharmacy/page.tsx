"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Pill,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { apiClient, ApiClientError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { isActionBlockedOffline } from "@/lib/offline-queue";
import { formatIstDate, formatIstDateTime, formatPaiseToINR } from "@/lib/formatters";
import {
  EmptyState,
  ErrorBanner,
  FeatureDisabledNotice,
  LoadingState,
} from "@/components/FeedbackStates";
import type {
  PatientRecord,
  PharmacyBatch,
  PharmacyItem,
  PharmacyReturnRecord,
  ScheduleH1Entry,
  VisitSummary,
} from "@/lib/types";

export default function PharmacyPage() {
  const { context, isOnline, hasRole } = useAuth();
  const [featureDisabled, setFeatureDisabled] = useState(false);
  const [items, setItems] = useState<PharmacyItem[]>([]);
  const [batches, setBatches] = useState<PharmacyBatch[]>([]);
  const [returns, setReturns] = useState<PharmacyReturnRecord[]>([]);
  const [h1Entries, setH1Entries] = useState<ScheduleH1Entry[]>([]);
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [visits, setVisits] = useState<VisitSummary[]>([]);
  const [skuFilter, setSkuFilter] = useState("");
  const [loading, setLoading] = useState(true);

  // Dispense form (POST /pharmacy/dispense)
  const [patientQuery, setPatientQuery] = useState("");
  const [dispensePatientId, setDispensePatientId] = useState("");
  const [dispenseVisitId, setDispenseVisitId] = useState("");
  const [patientAddress, setPatientAddress] = useState("12 MG Road, Pune 411001");
  const [dispenseSku, setDispenseSku] = useState("SYN-PARA");
  const [dispenseQty, setDispenseQty] = useState("2");

  async function handleSearchPatients() {
    setError(null);
    try {
      const res = await apiClient.searchPatients(patientQuery);
      setPatients(res);
      if (res[0]) {
        setDispensePatientId(res[0].id);
        const matchVisit = visits.find((v) => v.patient_id === res[0].id);
        if (matchVisit) setDispenseVisitId(matchVisit.id);
      }
    } catch (err) {
      setError(err);
    }
  }

  // Return form (POST /pharmacy/returns)
  const [returnPatientId, setReturnPatientId] = useState("");
  const [returnBatchId, setReturnBatchId] = useState("");
  const [returnQty, setReturnQty] = useState("1");
  const [returnReason, setReturnReason] = useState("Unused sealed strip returned");

  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadPharmacy = useCallback(async (filterSku?: string) => {
    setLoading(true);
    setError(null);
    try {
      const [iRes, bRes, rRes, hRes, pRes, vRes] = await Promise.all([
        apiClient.listPharmacyItems(),
        apiClient.listPharmacyBatches(filterSku || undefined),
        apiClient.listPharmacyReturns(),
        apiClient.listScheduleH1(),
        apiClient.searchPatients(),
        apiClient.listVisits(),
      ]);
      setItems(iRes);
      setBatches(bRes);
      setReturns(rRes);
      setH1Entries(hRes);
      setPatients(pRes);
      setVisits(vRes);
      if (iRes[0] && !dispenseSku) setDispenseSku(iRes[0].sku);
      if (pRes[0] && !dispensePatientId) {
        setDispensePatientId(pRes[0].id);
        setReturnPatientId(pRes[0].id);
      }
      if (vRes[0] && !dispenseVisitId) setDispenseVisitId(vRes[0].id);
      if (bRes[0] && !returnBatchId) setReturnBatchId(bRes[0].id);
      setFeatureDisabled(false);
    } catch (err) {
      if (err instanceof ApiClientError && err.isFeatureDisabled) {
        setFeatureDisabled(true);
      } else {
        setError(err);
      }
    } finally {
      setLoading(false);
    }
  }, [dispenseSku, dispensePatientId, dispenseVisitId, returnBatchId]);

  useEffect(() => {
    void loadPharmacy(skuFilter);
  }, [loadPharmacy, skuFilter, context?.branch_code]);

  async function handleDispense(e: React.FormEvent) {
    e.preventDefault();
    const check = isActionBlockedOffline(isOnline, "DISPENSE_PHARMACY_BATCH");
    if (check.blocked) {
      setError(new Error(check.message));
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await apiClient.dispensePharmacy({
        patient_id: dispensePatientId,
        visit_id: dispenseVisitId,
        patient_address: patientAddress.trim(),
        items: [{ sku: dispenseSku, quantity: Number(dispenseQty) }],
      });
      setNotice(`FEFO dispensed ${dispenseQty}x ${dispenseSku} atomically.`);
      await loadPharmacy(skuFilter);
    } catch (err) {
      setError(err);
    }
  }

  async function handleCreateReturn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await apiClient.createPharmacyReturn({
        patient_id: returnPatientId,
        batch_id: returnBatchId,
        quantity: Number(returnQty),
        reason: returnReason.trim(),
      });
      setNotice(`Return ${created.id.slice(0, 8)} queued for inspection (${created.status}).`);
      await loadPharmacy(skuFilter);
    } catch (err) {
      setError(err);
    }
  }

  async function handleInspectReturn(id: string, decision: "APPROVED" | "REJECTED") {
    setError(null);
    try {
      await apiClient.inspectPharmacyReturn(id, { decision });
      setNotice(`Return ${id.slice(0, 8)} ${decision}.`);
      await loadPharmacy(skuFilter);
    } catch (err) {
      setError(err);
    }
  }

  if (featureDisabled) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-bold text-slate-900">Pharmacy POS & FEFO Inventory</h1>
        <FeatureDisabledNotice moduleName="Pharmacy & FEFO Inventory" featureFlag="pharmacy" />
      </div>
    );
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Pharmacy FEFO Dispensing, Schedule H1 & Return Inspection
          </h1>
          <p className="text-xs text-slate-600">
            Branch: <strong>{context?.branch ?? "—"}</strong> • Catalog: {items.length} SKUs •
            Active Batches: {batches.length}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadPharmacy(skuFilter)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh Stock
        </button>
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

      <div className="grid gap-5 xl:grid-cols-12">
        {/* Left: Dispense + Returns */}
        <div className="space-y-5 xl:col-span-5">
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Pill className="h-4 w-4 text-teal-700" aria-hidden="true" />
              FEFO Dispense POS (`POST /pharmacy/dispense`)
            </h2>
            <form onSubmit={(e) => void handleDispense(e)} className="space-y-2.5 text-xs">
              <div className="flex gap-1.5">
                <input
                  type="search"
                  value={patientQuery}
                  onChange={(e) => setPatientQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSearchPatients();
                    }
                  }}
                  placeholder="Search patient UHID / Name / Phone..."
                  aria-label="Search pharmacy patient"
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1"
                />
                <button
                  type="button"
                  onClick={() => void handleSearchPatients()}
                  className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Find
                </button>
              </div>
              <select
                aria-label="Patient for dispense"
                value={dispensePatientId}
                onChange={(e) => {
                  const pid = e.target.value;
                  setDispensePatientId(pid);
                  const matchVisit = visits.find((v) => v.patient_id === pid);
                  if (matchVisit) setDispenseVisitId(matchVisit.id);
                }}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.uhid})
                  </option>
                ))}
              </select>
              <select
                aria-label="Visit for dispense"
                value={dispenseVisitId}
                onChange={(e) => setDispenseVisitId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                {(() => {
                  const patVisits = visits.filter((v) => v.patient_id === dispensePatientId);
                  const list = patVisits.length > 0 ? patVisits : visits.slice(0, 100);
                  return list.map((v) => (
                    <option key={v.id} value={v.id}>
                      Token #{v.token_no} — {v.patient_name || "Visit"} ({v.state})
                    </option>
                  ));
                })()}
              </select>
              <input
                type="text"
                required
                value={patientAddress}
                onChange={(e) => setPatientAddress(e.target.value)}
                placeholder="Patient address (Schedule H1 compliance)"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
              <div className="grid grid-cols-3 gap-2">
                <select
                  aria-label="Medicine SKU"
                  value={dispenseSku}
                  onChange={(e) => setDispenseSku(e.target.value)}
                  className="col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5"
                >
                  {items.map((it) => (
                    <option key={it.id} value={it.sku}>
                      {it.sku} — {it.brand_name} ({it.schedule_class})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  required
                  value={dispenseQty}
                  onChange={(e) => setDispenseQty(e.target.value)}
                  aria-label="Dispense quantity"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <button
                type="submit"
                disabled={!dispensePatientId || !dispenseVisitId}
                className="w-full rounded-lg bg-teal-700 px-3 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                Dispense via Server FEFO Lock
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <RotateCcw className="h-4 w-4 text-amber-700" aria-hidden="true" />
              Return & Quarantine Inspection (`POST /pharmacy/returns`)
            </h2>
            <form onSubmit={(e) => void handleCreateReturn(e)} className="space-y-2 text-xs">
              <select
                aria-label="Return patient"
                value={returnPatientId}
                onChange={(e) => setReturnPatientId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.uhid})
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-2">
                <select
                  aria-label="Return batch"
                  value={returnBatchId}
                  onChange={(e) => setReturnBatchId(e.target.value)}
                  className="col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5"
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.sku} • {b.batch_no}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  required
                  value={returnQty}
                  onChange={(e) => setReturnQty(e.target.value)}
                  aria-label="Return quantity"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <input
                type="text"
                required
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="Return reason"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
              <button
                type="submit"
                disabled={!returnPatientId || !returnBatchId}
                className="w-full rounded-lg bg-amber-700 px-3 py-2 font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
              >
                Submit Return for Inspection
              </button>
            </form>

            {returns.length > 0 ? (
              <div className="space-y-1.5 border-t border-slate-100 pt-2.5 text-xs">
                {returns.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-2"
                  >
                    <div>
                      <p className="font-semibold">
                        Qty {r.quantity} • {r.status}
                      </p>
                      <p className="text-[11px] text-slate-600">{r.reason}</p>
                    </div>
                    {r.status === "PENDING_INSPECTION" && hasRole(["pharmacist"]) ? (
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => void handleInspectReturn(r.id, "APPROVED")}
                          className="rounded bg-emerald-700 px-2 py-1 text-[10px] font-semibold text-white"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleInspectReturn(r.id, "REJECTED")}
                          className="rounded bg-rose-700 px-2 py-1 text-[10px] font-semibold text-white"
                        >
                          Reject
                        </button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        </div>

        {/* Right: FEFO Batch Table + Schedule H1 */}
        <div className="space-y-5 xl:col-span-7">
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Branch FEFO Batch Ledger (`GET /pharmacy/batches`)
              </h2>
              <select
                aria-label="Filter batches by SKU"
                value={skuFilter}
                onChange={(e) => setSkuFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
              >
                <option value="">All SKUs</option>
                {items.map((it) => (
                  <option key={it.id} value={it.sku}>
                    {it.sku}
                  </option>
                ))}
              </select>
            </div>

            {loading ? (
              <LoadingState label="Loading FEFO batches..." />
            ) : batches.length === 0 ? (
              <EmptyState
                title="No batches found"
                description="No batches matched this branch/SKU filter."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-2.5 py-2">SKU / Brand</th>
                      <th className="px-2.5 py-2">Batch</th>
                      <th className="px-2.5 py-2">Expiry</th>
                      <th className="px-2.5 py-2">Qty</th>
                      <th className="px-2.5 py-2">MRP</th>
                      <th className="px-2.5 py-2">State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {batches.map((b) => {
                      const expired = b.expiry_date <= todayIso;
                      return (
                        <tr
                          key={b.id}
                          className={expired || b.quarantined ? "bg-rose-50/70" : ""}
                        >
                          <td className="px-2.5 py-2">
                            <p className="font-semibold text-slate-900">{b.brand_name}</p>
                            <p className="font-mono text-[10px] text-slate-500">{b.sku}</p>
                          </td>
                          <td className="px-2.5 py-2 font-mono">{b.batch_no}</td>
                          <td className="px-2.5 py-2 font-mono">{formatIstDate(b.expiry_date)}</td>
                          <td className="px-2.5 py-2 font-mono font-bold">{b.qty_on_hand}</td>
                          <td className="px-2.5 py-2 font-mono">{formatPaiseToINR(b.mrp_paise)}</td>
                          <td className="px-2.5 py-2">
                            {b.quarantined ? (
                              <span className="rounded bg-amber-700 px-2 py-0.5 text-[10px] font-semibold text-white">
                                QUARANTINED
                              </span>
                            ) : expired ? (
                              <span className="inline-flex items-center gap-1 rounded bg-rose-700 px-2 py-0.5 text-[10px] font-semibold text-white">
                                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                EXPIRED
                              </span>
                            ) : (
                              <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                                FEFO Active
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

          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ClipboardList className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Schedule H1 Dispense Register (`GET /pharmacy/schedule-h1`)
            </h2>
            {h1Entries.length === 0 ? (
              <p className="text-xs text-slate-500">No Schedule H1 dispenses recorded in branch.</p>
            ) : (
              <div className="space-y-1.5 text-xs">
                {h1Entries.map((h) => (
                  <div
                    key={h.id}
                    className="flex flex-wrap items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-2"
                  >
                    <span>
                      <strong>{h.brand_name}</strong> ({h.batch_no}) × {h.quantity}
                    </span>
                    <span className="font-mono text-[11px] text-slate-600">
                      {h.patient_name || "Patient"} • {formatIstDateTime(h.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
