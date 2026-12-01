"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  FlaskConical,
  Lock,
  Printer,
  RefreshCw,
} from "lucide-react";
import { apiClient, ApiClientError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { isActionBlockedOffline } from "@/lib/offline-queue";
import { formatIstDateTime } from "@/lib/formatters";
import {
  EmptyState,
  ErrorBanner,
  FeatureDisabledNotice,
  LoadingState,
} from "@/components/FeedbackStates";
import { PrintPreviewModal } from "@/components/PrintPreviewModal";
import type {
  LabCatalogItem,
  LabCriticalAlert,
  LabOrderRecord,
  PatientRecord,
  VisitSummary,
} from "@/lib/types";

export default function LabDiagnosticsPage() {
  const { context, isOnline, hasRole } = useAuth();
  const [featureDisabled, setFeatureDisabled] = useState(false);
  const [catalog, setCatalog] = useState<LabCatalogItem[]>([]);
  const [orders, setOrders] = useState<LabOrderRecord[]>([]);
  const [alerts, setAlerts] = useState<LabCriticalAlert[]>([]);
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [visits, setVisits] = useState<VisitSummary[]>([]);
  const [loading, setLoading] = useState(true);

  // Create Order
  const [patientQuery, setPatientQuery] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [orderPatientId, setOrderPatientId] = useState("");
  const [orderVisitId, setOrderVisitId] = useState("");
  const [orderTestCode, setOrderTestCode] = useState("");

  async function handleSearchPatients() {
    setError(null);
    try {
      const res = await apiClient.searchPatients(patientQuery);
      setPatients(res);
      if (res[0]) {
        setOrderPatientId(res[0].id);
        const matchVisit = visits.find((v) => v.patient_id === res[0].id);
        if (matchVisit) setOrderVisitId(matchVisit.id);
      }
    } catch (err) {
      setError(err);
    }
  }

  // Sample & Result inputs keyed per order
  const [barcodeByOrder, setBarcodeByOrder] = useState<Record<string, string>>({});
  const [valueByOrder, setValueByOrder] = useState<Record<string, string>>({});
  const [textByOrder, setTextByOrder] = useState<Record<string, string>>({});
  const [printOrder, setPrintOrder] = useState<LabOrderRecord | null>(null);

  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadLab = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, oRes, aRes, pRes, vRes] = await Promise.all([
        apiClient.listLabCatalog(),
        apiClient.listLabOrders(),
        apiClient.listLabCriticalAlerts(),
        apiClient.searchPatients(),
        apiClient.listVisits(),
      ]);
      setCatalog(cRes);
      setOrders(oRes);
      setAlerts(aRes);
      setPatients(pRes);
      setVisits(vRes);
      if (cRes[0] && !orderTestCode) setOrderTestCode(cRes[0].code);
      if (pRes[0] && !orderPatientId) setOrderPatientId(pRes[0].id);
      if (vRes[0] && !orderVisitId) setOrderVisitId(vRes[0].id);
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
  }, [orderTestCode, orderPatientId, orderVisitId]);

  useEffect(() => {
    void loadLab();
  }, [loadLab, context?.branch_code]);

  async function handleCreateOrder(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await apiClient.createLabOrder({
        patient_id: orderPatientId,
        visit_id: orderVisitId,
        test_code: orderTestCode,
      });
      setNotice(`Lab order ${created.test_code} placed.`);
      await loadLab();
    } catch (err) {
      setError(err);
    }
  }

  async function handleCollectSample(orderId: string) {
    const barcode = barcodeByOrder[orderId]?.trim() || `SMP-${orderId.slice(0, 8)}`;
    setError(null);
    try {
      await apiClient.collectLabSample(orderId, { sample_barcode: barcode });
      setNotice(`Sample ${barcode} collected; TAT SLA started.`);
      await loadLab();
    } catch (err) {
      setError(err);
    }
  }

  async function handleProcess(orderId: string) {
    setError(null);
    try {
      await apiClient.processLabOrder(orderId);
      setNotice("Order transitioned to IN_PROCESS.");
      await loadLab();
    } catch (err) {
      setError(err);
    }
  }

  async function handleSaveResult(order: LabOrderRecord) {
    setError(null);
    const numStr = valueByOrder[order.id]?.trim();
    const txtStr = textByOrder[order.id]?.trim();
    try {
      await apiClient.saveLabResultDraft(order.id, {
        result_value: numStr ? Number(numStr) : undefined,
        result_text: txtStr || undefined,
        unit: order.unit || "mg/dL",
      });
      setNotice(`Encrypted draft result saved for ${order.test_code}.`);
      await loadLab();
    } catch (err) {
      setError(err);
    }
  }

  async function handleVerify(orderId: string) {
    const check = isActionBlockedOffline(isOnline, "VERIFY_LAB_RESULT");
    if (check.blocked) {
      setError(new Error(check.message));
      return;
    }
    setError(null);
    try {
      await apiClient.verifyLabResult(orderId);
      setNotice("Result VERIFIED & locked by clinician.");
      await loadLab();
    } catch (err) {
      setError(err);
    }
  }

  async function handleAckAlert(alertId: string) {
    setError(null);
    try {
      await apiClient.acknowledgeCriticalAlert(alertId);
      setNotice("Critical value read-back acknowledged.");
      await loadLab();
    } catch (err) {
      setError(err);
    }
  }

  if (featureDisabled) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-bold text-slate-900">Lab & Diagnostics (LIS)</h1>
        <FeatureDisabledNotice moduleName="Lab & Diagnostics (LIS)" featureFlag="lab" />
      </div>
    );
  }

  const canVerify = hasRole(["doctor"]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Lab Queue, Sample Barcodes, Verify & Critical Read-Back
          </h1>
          <p className="text-xs text-slate-600">
            Branch: <strong>{context?.branch ?? "—"}</strong> • Orders: {orders.length} •
            Unacknowledged Critical Alerts: {alerts.length}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadLab()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh Lab Queue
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

      {/* Critical Alerts Banner */}
      {alerts.length > 0 ? (
        <section className="rounded-xl border border-rose-300 bg-rose-50 p-4 space-y-2">
          <h2 className="flex items-center gap-2 text-sm font-bold text-rose-950">
            <AlertOctagon className="h-4 w-4 text-rose-700" aria-hidden="true" />
            Critical Value Alerts (`GET /lab/critical-alerts`)
          </h2>
          <div className="space-y-2">
            {alerts.map((al) => (
              <div
                key={al.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-rose-900">
                    {al.test_code}: {al.result_value ?? al.result_text} {al.unit}
                  </span>
                  <span className="ml-2 text-slate-500">
                    {formatIstDateTime(al.created_at)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleAckAlert(al.id)}
                  className="rounded bg-rose-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-rose-800"
                >
                  Acknowledge Read-Back
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-12">
        {/* Left: Create Order */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 xl:col-span-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <FlaskConical className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Create Lab Order (`POST /lab/orders`)
          </h2>
          <form onSubmit={(e) => void handleCreateOrder(e)} className="space-y-2.5 text-xs">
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
                aria-label="Search lab patient"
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
              aria-label="Lab order patient"
              value={orderPatientId}
              onChange={(e) => {
                const pid = e.target.value;
                setOrderPatientId(pid);
                const matchVisit = visits.find((v) => v.patient_id === pid);
                if (matchVisit) setOrderVisitId(matchVisit.id);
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
              aria-label="Lab order visit"
              value={orderVisitId}
              onChange={(e) => setOrderVisitId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            >
              {(() => {
                const patVisits = visits.filter((v) => v.patient_id === orderPatientId);
                const list = patVisits.length > 0 ? patVisits : visits.slice(0, 100);
                return list.map((v) => (
                  <option key={v.id} value={v.id}>
                    Token #{v.token_no} — {v.patient_name || "Visit"}
                  </option>
                ));
              })()}
            </select>
            <select
              aria-label="Lab test catalog"
              value={orderTestCode}
              onChange={(e) => setOrderTestCode(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            >
              {catalog.map((c) => (
                <option key={c.id} value={c.code}>
                  {c.code} — {c.name} ({c.tat_target_minutes}m TAT)
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={!orderPatientId || !orderVisitId || !orderTestCode}
              className="w-full rounded-lg bg-teal-700 px-3 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              Place Lab Requisition
            </button>
          </form>
        </section>

        {/* Right: Lab Order Queue */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Branch Lab Order Queue ({orders.length})
            </h2>
            <input
              type="search"
              value={orderSearch}
              onChange={(e) => setOrderSearch(e.target.value)}
              placeholder="Filter by patient, barcode, status..."
              aria-label="Filter lab orders"
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
            />
          </div>
          {loading ? (
            <LoadingState label="Loading lab orders..." />
          ) : orders.length === 0 ? (
            <EmptyState
              title="No lab orders in branch"
              description="Place a lab requisition on the left to collect samples and enter results."
            />
          ) : (
            <div className="space-y-3">
              {orders
                .filter((ord) => {
                  const q = orderSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    (ord.patient_name || "").toLowerCase().includes(q) ||
                    (ord.sample_barcode || "").toLowerCase().includes(q) ||
                    ord.status.toLowerCase().includes(q) ||
                    (ord.test_code || "").toLowerCase().includes(q)
                  );
                })
                .map((ord) => (
                <div
                  key={ord.id}
                  className={`rounded-xl border p-3 text-xs space-y-2.5 ${
                    ord.is_critical ? "border-rose-300 bg-rose-50/40" : "border-slate-200"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {ord.test_name || ord.test_code} — {ord.patient_name || "Patient"}
                      </p>
                      <p className="font-mono text-[11px] text-slate-600">
                        Status: {ord.status} • Barcode: {ord.sample_barcode || "—"} • SLA:{" "}
                        <span
                          className={
                            ord.sla === "BREACHED"
                              ? "font-bold text-rose-700"
                              : ord.sla === "WARNING"
                                ? "font-bold text-amber-700"
                                : "text-emerald-700"
                          }
                        >
                          {ord.sla || "N/A"}
                        </span>
                      </p>
                    </div>
                    {ord.result_status === "VERIFIED" ? (
                      <button
                        type="button"
                        onClick={() => setPrintOrder(ord)}
                        className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                        Print Report
                      </button>
                    ) : null}
                  </div>

                  {ord.status === "ORDERED" ? (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={barcodeByOrder[ord.id] ?? ""}
                        onChange={(e) =>
                          setBarcodeByOrder((prev) => ({ ...prev, [ord.id]: e.target.value }))
                        }
                        placeholder={`Barcode (default SMP-${ord.id.slice(0, 8)})`}
                        className="flex-1 rounded border border-slate-300 px-2.5 py-1"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCollectSample(ord.id)}
                        className="rounded bg-slate-900 px-3 py-1 font-semibold text-white"
                      >
                        Collect Sample
                      </button>
                    </div>
                  ) : null}

                  {ord.status === "SAMPLE_COLLECTED" ? (
                    <button
                      type="button"
                      onClick={() => void handleProcess(ord.id)}
                      className="rounded bg-sky-700 px-3 py-1 font-semibold text-white"
                    >
                      Start Processing (`IN_PROCESS`)
                    </button>
                  ) : null}

                  {["SAMPLE_COLLECTED", "IN_PROCESS", "RESULT_DRAFT"].includes(ord.status) ? (
                    <div className="grid gap-2 sm:grid-cols-4">
                      <input
                        type="number"
                        step="0.01"
                        value={valueByOrder[ord.id] ?? (ord.result_value ?? "")}
                        onChange={(e) =>
                          setValueByOrder((prev) => ({ ...prev, [ord.id]: e.target.value }))
                        }
                        placeholder={`Numeric (${ord.unit || "unit"})`}
                        className="rounded border border-slate-300 px-2 py-1"
                      />
                      <input
                        type="text"
                        value={textByOrder[ord.id] ?? (ord.result_text ?? "")}
                        onChange={(e) =>
                          setTextByOrder((prev) => ({ ...prev, [ord.id]: e.target.value }))
                        }
                        placeholder="Optional text note"
                        className="rounded border border-slate-300 px-2 py-1"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveResult(ord)}
                        className="rounded bg-teal-700 px-3 py-1 font-semibold text-white"
                      >
                        Save Result Draft
                      </button>
                      <button
                        type="button"
                        disabled={!canVerify || !ord.result_id}
                        onClick={() => void handleVerify(ord.id)}
                        className="inline-flex items-center justify-center gap-1 rounded bg-slate-900 px-3 py-1 font-semibold text-white disabled:opacity-40"
                      >
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        Verify (Doctor)
                      </button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <PrintPreviewModal
        open={Boolean(printOrder)}
        title="Verified Diagnostic Lab Report (A4)"
        onClose={() => setPrintOrder(null)}
      >
        {printOrder ? (
          <div className="space-y-4 text-xs">
            <div className="flex justify-between border-b-2 border-teal-800 pb-3">
              <div>
                <h2 className="text-lg font-bold text-teal-900">
                  {context?.clinic ?? "Clinic"} — {context?.branch ?? "Diagnostics"}
                </h2>
                <p className="text-slate-600">Verified Laboratory Report</p>
              </div>
              <div className="text-right font-mono">
                <p>Barcode: {printOrder.sample_barcode || "—"}</p>
                <p>Collected: {formatIstDateTime(printOrder.collected_at)}</p>
              </div>
            </div>
            <p>
              <strong>Patient:</strong> {printOrder.patient_name || "—"}
            </p>
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-slate-300 text-left">
                  <th className="py-1.5">Test</th>
                  <th className="py-1.5">Value</th>
                  <th className="py-1.5">Unit</th>
                  <th className="py-1.5">Status</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="py-2 font-semibold">{printOrder.test_name || printOrder.test_code}</td>
                  <td className="py-2 font-mono font-bold">
                    {printOrder.result_value ?? printOrder.result_text ?? "—"}
                  </td>
                  <td className="py-2">{printOrder.unit || "—"}</td>
                  <td className="py-2">
                    {printOrder.result_status} {printOrder.is_critical ? "(CRITICAL)" : ""}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : null}
      </PrintPreviewModal>
    </div>
  );
}
