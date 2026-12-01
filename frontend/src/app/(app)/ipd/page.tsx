"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowLeftRight,
  BedDouble,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  FileCheck2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { apiClient, ApiClientError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { calculateNews2 } from "@/lib/clinical-cds";
import { isActionBlockedOffline } from "@/lib/offline-queue";
import { formatIstDateTime, formatPaiseToINR, parseRupeesToPaise } from "@/lib/formatters";
import {
  EmptyState,
  ErrorBanner,
  FeatureDisabledNotice,
  LoadingState,
} from "@/components/FeedbackStates";
import type {
  BedRecord,
  DoctorOption,
  IpdAdmission,
  MarEntry,
  PatientRecord,
  TpaClaimRecord,
  WardRecord,
} from "@/lib/types";

export default function IpdWardsPage() {
  const { context, isOnline } = useAuth();
  const [featureDisabled, setFeatureDisabled] = useState(false);
  const [wards, setWards] = useState<WardRecord[]>([]);
  const [beds, setBeds] = useState<BedRecord[]>([]);
  const [admissions, setAdmissions] = useState<IpdAdmission[]>([]);
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [loading, setLoading] = useState(true);

  // Selected admission details
  const [selectedAdm, setSelectedAdm] = useState<IpdAdmission | null>(null);
  const [marList, setMarList] = useState<MarEntry[]>([]);
  const [claims, setClaims] = useState<TpaClaimRecord[]>([]);

  // Admit form
  const [admitPatientId, setAdmitPatientId] = useState("");
  const [admitDoctorId, setAdmitDoctorId] = useState("");
  const [admitBedId, setAdmitBedId] = useState("");
  const [admitReason, setAdmitReason] = useState("");
  const [isMlc, setIsMlc] = useState(false);

  // Transfer form
  const [transferBedId, setTransferBedId] = useState("");
  const [transferReason, setTransferReason] = useState("Step-down / upgrade");

  // MAR form
  const [marDrug, setMarDrug] = useState("Inj. Ceftriaxone 1g");
  const [marDose, setMarDose] = useState("1 g");
  const [marRoute, setMarRoute] = useState("IV");
  const [marNotes, setMarNotes] = useState("");

  // Bedside NEWS2 Escalation Score (OHC 10BedICU / NABH deterioration chart)
  const [ipdRr, setIpdRr] = useState("18");
  const [ipdSpo2, setIpdSpo2] = useState("98");
  const [ipdSbp, setIpdSbp] = useState("120");
  const [ipdPulse, setIpdPulse] = useState("78");
  const [ipdTempF, setIpdTempF] = useState("98.6");
  const [ipdOxygen, setIpdOxygen] = useState(false);
  const [ipdAvpu, setIpdAvpu] = useState<"A" | "V" | "P" | "U">("A");
  const ipdNews2 = calculateNews2({
    rr: Number(ipdRr),
    spo2: Number(ipdSpo2),
    onOxygen: ipdOxygen,
    sbp: Number(ipdSbp),
    pulse: Number(ipdPulse),
    tempF: Number(ipdTempF),
    avpu: ipdAvpu,
  });

  // Clinical discharge + bill + advance
  const [finalDiagnosis, setFinalDiagnosis] = useState("");
  const [hospitalCourse, setHospitalCourse] = useState("");
  const [dischargeAdvice, setDischargeAdvice] = useState("");
  const [advanceRupees, setAdvanceRupees] = useState("5000.00");
  const [advanceMethod, setAdvanceMethod] = useState<"CASH" | "UPI" | "CARD">("UPI");

  // Claim form
  const [insurerName, setInsurerName] = useState("Star Health TPA");
  const [policyNo, setPolicyNo] = useState("");
  const [claimedRupees, setClaimedRupees] = useState("25000.00");

  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadIpd = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [wRes, bRes, aRes, pRes, dRes] = await Promise.all([
        apiClient.listIpdWards(),
        apiClient.listIpdBeds(),
        apiClient.listIpdAdmissions(),
        apiClient.searchPatients(),
        apiClient.listDoctors(),
      ]);
      setWards(wRes);
      setBeds(bRes);
      setAdmissions(aRes);
      setPatients(pRes);
      setDoctors(dRes);
      if (pRes[0] && !admitPatientId) setAdmitPatientId(pRes[0].id);
      if (dRes[0] && !admitDoctorId) setAdmitDoctorId(dRes[0].id);
      const avail = bRes.find((b) => b.status === "AVAILABLE");
      if (avail && !admitBedId) setAdmitBedId(avail.id);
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
  }, [admitPatientId, admitDoctorId, admitBedId]);

  useEffect(() => {
    void loadIpd();
  }, [loadIpd, context?.branch_code]);

  async function openAdmission(adm: IpdAdmission) {
    setSelectedAdm(adm);
    setError(null);
    const [mRes, cRes] = await Promise.allSettled([
      apiClient.listAdmissionMar(adm.id),
      apiClient.listAdmissionClaims(adm.id),
    ]);
    if (mRes.status === "fulfilled") setMarList(mRes.value);
    if (cRes.status === "fulfilled") setClaims(cRes.value);
  }

  async function handleAdmit(e: React.FormEvent) {
    e.preventDefault();
    const check = isActionBlockedOffline(isOnline, "ADMIT_OR_TRANSFER_BED");
    if (check.blocked) {
      setError(new Error(check.message));
      return;
    }
    setError(null);
    try {
      const created = await apiClient.admitIpdPatient({
        patient_id: admitPatientId,
        doctor_id: admitDoctorId,
        bed_id: admitBedId,
        admission_reason: admitReason.trim(),
        is_mlc: isMlc,
      });
      setNotice(`Admitted patient to bed (Admission ID: ${created.id}).`);
      setAdmitReason("");
      await loadIpd();
    } catch (err) {
      setError(err);
    }
  }

  async function handleTransfer() {
    if (!selectedAdm || !transferBedId) return;
    setError(null);
    try {
      const updated = await apiClient.transferIpdBed(selectedAdm.id, {
        target_bed_id: transferBedId,
        expected_version: selectedAdm.version,
        reason: transferReason.trim() || undefined,
      });
      setSelectedAdm(updated);
      setNotice("Atomic bed stay transfer completed with timestamp/tariff snapshot.");
      await loadIpd();
    } catch (err) {
      setError(err);
    }
  }

  async function handleCreateMar(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAdm) return;
    setError(null);
    try {
      await apiClient.createAdmissionMar(selectedAdm.id, {
        medication_name: marDrug.trim(),
        dose: marDose.trim(),
        route: marRoute.trim(),
        scheduled_at: new Date().toISOString(),
        notes: marNotes.trim() || undefined,
      });
      const updated = await apiClient.listAdmissionMar(selectedAdm.id);
      setMarList(updated);
      setNotice("Scheduled MAR order added.");
    } catch (err) {
      setError(err);
    }
  }

  async function handleAdministerMar(marId: string, status: "GIVEN" | "HELD" | "REFUSED") {
    if (!selectedAdm) return;
    setError(null);
    try {
      await apiClient.administerMar(marId, {
        status,
        administered_at: new Date().toISOString(),
      });
      setMarList(await apiClient.listAdmissionMar(selectedAdm.id));
      setNotice(`MAR entry marked ${status}.`);
    } catch (err) {
      setError(err);
    }
  }

  async function handleClinicalDischarge(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAdm) return;
    setError(null);
    try {
      const updated = await apiClient.clinicalDischargeIpd(selectedAdm.id, {
        expected_version: selectedAdm.version,
        discharge_summary: {
          final_diagnosis: finalDiagnosis.trim(),
          hospital_course: hospitalCourse.trim(),
          discharge_advice: dischargeAdvice.trim(),
        },
      });
      setSelectedAdm(updated);
      setNotice("Clinical discharge recorded independently of financial settlement.");
      await loadIpd();
    } catch (err) {
      setError(err);
    }
  }

  async function handleIpdAdvance(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAdm) return;
    setError(null);
    try {
      await apiClient.recordIpdAdvance(selectedAdm.id, {
        amount_paise: parseRupeesToPaise(advanceRupees),
        method: advanceMethod,
      });
      setNotice(`IPD advance ${formatPaiseToINR(parseRupeesToPaise(advanceRupees))} recorded.`);
    } catch (err) {
      setError(err);
    }
  }

  async function handleGenerateIpdBill(mode: "PROVISIONAL" | "FINAL") {
    if (!selectedAdm) return;
    setError(null);
    try {
      const inv = await apiClient.billIpdAdmission(selectedAdm.id, { mode });
      setNotice(
        `IPD ${mode} Bill created (${inv.invoice_no || inv.id.slice(0, 8)}): ${formatPaiseToINR(
          inv.total_paise
        )} incl. ${formatPaiseToINR(inv.tax_paise)} GST.`
      );
    } catch (err) {
      setError(err);
    }
  }

  async function handleCreateClaim(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAdm) return;
    setError(null);
    try {
      await apiClient.createAdmissionClaim(selectedAdm.id, {
        insurer_name: insurerName.trim(),
        policy_no: policyNo.trim(),
        claim_use: "preauthorization",
        claimed_paise: parseRupeesToPaise(claimedRupees),
      });
      setClaims(await apiClient.listAdmissionClaims(selectedAdm.id));
      setNotice("NHCX / TPA preauthorization claim created.");
    } catch (err) {
      setError(err);
    }
  }

  async function handleCleanBed(bedId: string) {
    setError(null);
    try {
      await apiClient.cleanIpdBed(bedId, { target_status: "AVAILABLE" });
      setNotice("Bed housekeeping cleared to AVAILABLE.");
      await loadIpd();
    } catch (err) {
      setError(err);
    }
  }

  if (featureDisabled) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-bold text-slate-900">IPD Ward / Bed Map & Nursing MAR</h1>
        <FeatureDisabledNotice moduleName="IPD Wards & Bed Management" featureFlag="ipd" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            IPD Wards, Bed Map, Nursing MAR & TPA Claims
          </h1>
          <p className="text-xs text-slate-600">
            Branch: <strong>{context?.branch ?? "—"}</strong> • Wards: {wards.length} • Beds:{" "}
            {beds.length} • Active Admissions: {admissions.length}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadIpd()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh Ward Map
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

      {loading ? (
        <LoadingState label="Loading IPD wards, beds & admissions..." />
      ) : (
        <>
          {/* Live Bed Map */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {beds.map((bed) => {
              const tariff = bed.daily_tariff_paise ?? 0;
              const isIcu = ["ICU", "CCU", "NICU"].includes(bed.ward_type || "");
              const tax5 = !isIcu && tariff > 500_000;
              return (
                <div
                  key={bed.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-sm font-bold text-slate-900">
                      <BedDouble className="h-4 w-4 text-teal-700" aria-hidden="true" />
                      {bed.bed_code}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        bed.status === "AVAILABLE"
                          ? "bg-emerald-100 text-emerald-800"
                          : bed.status === "OCCUPIED"
                            ? "bg-sky-100 text-sky-900"
                            : "bg-amber-100 text-amber-900"
                      }`}
                    >
                      {bed.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">
                    {bed.ward_name || bed.ward_code} ({bed.ward_type})
                  </p>
                  <p className="font-mono text-xs text-slate-800">
                    {formatPaiseToINR(tariff)}/day •{" "}
                    <span className={tax5 ? "font-semibold text-amber-800" : "text-emerald-700"}>
                      {tax5 ? "5% GST (No ITC)" : "0% Exempt"}
                    </span>
                  </p>
                  {bed.status === "CLEANING" || bed.status === "MAINTENANCE" ? (
                    <button
                      type="button"
                      onClick={() => void handleCleanBed(bed.id)}
                      className="inline-flex w-full items-center justify-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                    >
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      Mark Clean & AVAILABLE
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="grid gap-6 xl:grid-cols-12">
            {/* Left: Admit + Active Admissions List */}
            <div className="space-y-5 xl:col-span-5">
              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  Admit Patient (`POST /ipd/admissions`)
                </h2>
                <form onSubmit={(e) => void handleAdmit(e)} className="space-y-2.5 text-xs">
                  <select
                    aria-label="Admit patient"
                    value={admitPatientId}
                    onChange={(e) => setAdmitPatientId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  >
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.uhid})
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label="Admitting doctor"
                      value={admitDoctorId}
                      onChange={(e) => setAdmitDoctorId(e.target.value)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                    >
                      {doctors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.display_name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Target bed"
                      value={admitBedId}
                      onChange={(e) => setAdmitBedId(e.target.value)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                    >
                      {beds.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.bed_code} ({b.status})
                        </option>
                      ))}
                    </select>
                  </div>
                  <input
                    type="text"
                    required
                    value={admitReason}
                    onChange={(e) => setAdmitReason(e.target.value)}
                    placeholder="Admission reason *"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
                  />
                  <label className="flex items-center gap-2 text-slate-700">
                    <input
                      type="checkbox"
                      checked={isMlc}
                      onChange={(e) => setIsMlc(e.target.checked)}
                    />
                    Medico-Legal Case (`is_mlc` 10-year hold)
                  </label>
                  <button
                    type="submit"
                    className="w-full rounded-lg bg-teal-700 px-3 py-2 font-semibold text-white hover:bg-teal-800"
                  >
                    Admit to Bed
                  </button>
                </form>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                <h2 className="text-sm font-semibold text-slate-900">
                  Branch Admissions (`GET /ipd/admissions`)
                </h2>
                {admissions.length === 0 ? (
                  <EmptyState
                    title="No IPD admissions"
                    description="Admit a patient above to manage bed transfers, MAR, billing & TPA claims."
                  />
                ) : (
                  <div className="space-y-2">
                    {admissions.map((adm) => (
                      <button
                        key={adm.id}
                        type="button"
                        onClick={() => void openAdmission(adm)}
                        className={`w-full rounded-lg border p-3 text-left text-xs ${
                          selectedAdm?.id === adm.id
                            ? "border-teal-600 bg-teal-50/50"
                            : "border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-900">
                            {adm.patient_name || adm.uhid}
                          </span>
                          <span className="font-mono text-[11px] text-teal-800">
                            {adm.bed_code} • v{adm.version}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-600">
                          Clinical: {adm.clinical_status} • Fin: {adm.financial_status || "OPEN"}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Right: Selected Admission Workbench */}
            <div className="space-y-5 xl:col-span-7">
              {selectedAdm ? (
                <>
                  {/* Bed Transfer + Stays */}
                  <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <ArrowLeftRight className="h-4 w-4 text-teal-700" aria-hidden="true" />
                      Bed Transfer & Stay Intervals ({selectedAdm.bed_code})
                    </h2>
                    <div className="grid gap-2 text-xs sm:grid-cols-3">
                      <select
                        aria-label="Transfer target bed"
                        value={transferBedId}
                        onChange={(e) => setTransferBedId(e.target.value)}
                        className="rounded border border-slate-300 px-2 py-1.5"
                      >
                        <option value="">Select target bed...</option>
                        {beds
                          .filter((b) => b.id !== selectedAdm.current_bed_id)
                          .map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.bed_code} ({b.ward_type}, {b.status})
                            </option>
                          ))}
                      </select>
                      <input
                        type="text"
                        value={transferReason}
                        onChange={(e) => setTransferReason(e.target.value)}
                        placeholder="Transfer reason"
                        className="rounded border border-slate-300 px-2 py-1.5"
                      />
                      <button
                        type="button"
                        disabled={!transferBedId}
                        onClick={() => void handleTransfer()}
                        className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        Atomic Transfer
                      </button>
                    </div>
                    {(selectedAdm.bed_stays ?? []).length > 0 ? (
                      <div className="space-y-1 text-[11px] text-slate-600">
                        {selectedAdm.bed_stays!.map((s) => (
                          <div key={s.id} className="rounded bg-slate-50 px-2.5 py-1 font-mono">
                            {s.bed_code} ({s.ward_code}) • {formatPaiseToINR(s.daily_tariff_paise)}
                            /day • {formatIstDateTime(s.started_at)} →{" "}
                            {s.ended_at ? formatIstDateTime(s.ended_at) : "ACTIVE"}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </section>

                  {/* Bedside NEWS2 Escalation Monitor & Nursing MAR */}
                  <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        <ClipboardCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
                        Nursing Bedside NEWS2 & 5-Rights MAR
                      </h2>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-bold ${
                          ipdNews2.band === "HIGH"
                            ? "bg-rose-100 text-rose-900"
                            : ipdNews2.band === "MEDIUM" || ipdNews2.band === "LOW_MEDIUM"
                              ? "bg-amber-100 text-amber-900"
                              : "bg-emerald-100 text-emerald-900"
                        }`}
                      >
                        NEWS2: {ipdNews2.score} ({ipdNews2.band})
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2 text-[11px]">
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-7">
                        <label className="block">
                          RR (/m)
                          <input type="number" value={ipdRr} onChange={(e) => setIpdRr(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                        </label>
                        <label className="block">
                          SpO2 (%)
                          <input type="number" value={ipdSpo2} onChange={(e) => setIpdSpo2(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                        </label>
                        <label className="block">
                          SBP
                          <input type="number" value={ipdSbp} onChange={(e) => setIpdSbp(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                        </label>
                        <label className="block">
                          Pulse
                          <input type="number" value={ipdPulse} onChange={(e) => setIpdPulse(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                        </label>
                        <label className="block">
                          Temp °F
                          <input type="number" step="0.1" value={ipdTempF} onChange={(e) => setIpdTempF(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                        </label>
                        <label className="block">
                          AVPU
                          <select value={ipdAvpu} onChange={(e) => setIpdAvpu(e.target.value as "A" | "V" | "P" | "U")} className="mt-0.5 w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs">
                            <option value="A">A</option>
                            <option value="V">V</option>
                            <option value="P">P</option>
                            <option value="U">U</option>
                          </select>
                        </label>
                        <div className="flex flex-col justify-end gap-1">
                          <label className="flex items-center gap-1 font-medium">
                            <input type="checkbox" checked={ipdOxygen} onChange={(e) => setIpdOxygen(e.target.checked)} />
                            On O2
                          </label>
                          <button
                            type="button"
                            onClick={() => setMarNotes(`NEWS2=${ipdNews2.score} (${ipdNews2.band}): RR ${ipdRr}, SpO2 ${ipdSpo2}%, SBP ${ipdSbp}, HR ${ipdPulse}, T ${ipdTempF}F`)}
                            className="rounded border border-teal-700 bg-white px-1.5 py-1 font-semibold text-teal-800 hover:bg-teal-50"
                          >
                            Stamp MAR
                          </button>
                        </div>
                      </div>
                      <p className="text-slate-700">{ipdNews2.guidance}</p>
                    </div>
                    <form onSubmit={(e) => void handleCreateMar(e)} className="grid gap-2 text-xs sm:grid-cols-5">
                      <input
                        type="text"
                        required
                        value={marDrug}
                        onChange={(e) => setMarDrug(e.target.value)}
                        placeholder="Medication"
                        className="rounded border border-slate-300 px-2 py-1.5"
                      />
                      <input
                        type="text"
                        required
                        value={marDose}
                        onChange={(e) => setMarDose(e.target.value)}
                        placeholder="Dose"
                        className="rounded border border-slate-300 px-2 py-1.5"
                      />
                      <input
                        type="text"
                        required
                        value={marRoute}
                        onChange={(e) => setMarRoute(e.target.value)}
                        placeholder="Route"
                        className="rounded border border-slate-300 px-2 py-1.5"
                      />
                      <input
                        type="text"
                        value={marNotes}
                        onChange={(e) => setMarNotes(e.target.value)}
                        placeholder="Notes (optional)"
                        className="rounded border border-slate-300 px-2 py-1.5"
                      />
                      <button
                        type="submit"
                        className="rounded bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800"
                      >
                        Schedule MAR
                      </button>
                    </form>
                    <div className="space-y-1.5 text-xs">
                      {marList.map((m) => (
                        <div
                          key={m.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 px-3 py-2"
                        >
                          <div>
                            <p className="font-semibold">
                              {m.medication_name} • {m.dose} ({m.route})
                            </p>
                            <p className="font-mono text-[10px] text-slate-500">
                              Status: {m.status} • Sched: {formatIstDateTime(m.scheduled_at)}
                            </p>
                          </div>
                          {m.status === "SCHEDULED" ? (
                            <div className="flex gap-1">
                              {(["GIVEN", "HELD", "REFUSED"] as const).map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() => void handleAdministerMar(m.id, st)}
                                  className="rounded border border-slate-300 px-2 py-0.5 text-[10px] font-semibold hover:bg-slate-100"
                                >
                                  {st}
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Advance, IPD Bill & NHCX/TPA Claims */}
                  <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <CreditCard className="h-4 w-4 text-teal-700" aria-hidden="true" />
                      IPD Advances, Billing & NHCX/TPA Claims
                    </h2>
                    <form onSubmit={(e) => void handleIpdAdvance(e)} className="flex flex-wrap gap-2 text-xs">
                      <input
                        type="text"
                        value={advanceRupees}
                        onChange={(e) => setAdvanceRupees(e.target.value)}
                        aria-label="Advance INR"
                        className="w-28 rounded border border-slate-300 px-2 py-1.5"
                      />
                      <select
                        aria-label="Advance method"
                        value={advanceMethod}
                        onChange={(e) =>
                          setAdvanceMethod(e.target.value as "CASH" | "UPI" | "CARD")
                        }
                        className="rounded border border-slate-300 px-2 py-1.5"
                      >
                        <option value="UPI">UPI</option>
                        <option value="CASH">CASH</option>
                        <option value="CARD">CARD</option>
                      </select>
                      <button
                        type="submit"
                        className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white"
                      >
                        Collect Advance
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleGenerateIpdBill("PROVISIONAL")}
                        className="rounded border border-teal-700 px-3 py-1.5 font-semibold text-teal-800"
                      >
                        Provisional Bill
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleGenerateIpdBill("FINAL")}
                        className="rounded bg-teal-700 px-3 py-1.5 font-semibold text-white"
                      >
                        Final IPD Bill
                      </button>
                    </form>

                    <form onSubmit={(e) => void handleCreateClaim(e)} className="grid gap-2 border-t border-slate-100 pt-2.5 text-xs sm:grid-cols-4">
                      <input
                        type="text"
                        required
                        value={insurerName}
                        onChange={(e) => setInsurerName(e.target.value)}
                        placeholder="Insurer / TPA"
                        className="rounded border border-slate-300 px-2 py-1.5"
                      />
                      <input
                        type="text"
                        required
                        value={policyNo}
                        onChange={(e) => setPolicyNo(e.target.value)}
                        placeholder="Policy #"
                        className="rounded border border-slate-300 px-2 py-1.5"
                      />
                      <input
                        type="text"
                        value={claimedRupees}
                        onChange={(e) => setClaimedRupees(e.target.value)}
                        placeholder="Claim INR"
                        className="rounded border border-slate-300 px-2 py-1.5"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center justify-center gap-1 rounded bg-sky-700 px-3 py-1.5 font-semibold text-white"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Submit NHCX Claim
                      </button>
                    </form>
                    {claims.length > 0 ? (
                      <div className="space-y-1 text-[11px]">
                        {claims.map((c) => (
                          <div key={c.id} className="rounded bg-sky-50 px-2.5 py-1.5 font-mono">
                            {c.insurer_name} ({c.policy_no}) • {c.status} • Requested:{" "}
                            {formatPaiseToINR(c.claimed_paise)}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </section>

                  {/* Clinical Discharge */}
                  <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <FileCheck2 className="h-4 w-4 text-teal-700" aria-hidden="true" />
                      Clinical Discharge Summary (Decoupled from Financial Settlement)
                    </h2>
                    <form onSubmit={(e) => void handleClinicalDischarge(e)} className="space-y-2 text-xs">
                      <input
                        type="text"
                        required
                        value={finalDiagnosis}
                        onChange={(e) => setFinalDiagnosis(e.target.value)}
                        placeholder="Final ICD-10 Diagnosis *"
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                      />
                      <textarea
                        rows={2}
                        required
                        value={hospitalCourse}
                        onChange={(e) => setHospitalCourse(e.target.value)}
                        placeholder="Hospital course & procedures *"
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                      />
                      <input
                        type="text"
                        required
                        value={dischargeAdvice}
                        onChange={(e) => setDischargeAdvice(e.target.value)}
                        placeholder="Discharge medications & red-flag advice *"
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="submit"
                          className="rounded bg-teal-700 px-3 py-1.5 font-semibold text-white"
                        >
                          Sign Clinical Discharge
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiClient.completeIpdDischarge(selectedAdm.id, {
                                expected_version: selectedAdm.version,
                              });
                              setNotice("Gate-pass discharge completed.");
                              await loadIpd();
                            } catch (err) {
                              setError(err);
                            }
                          }}
                          className="rounded border border-slate-300 px-3 py-1.5 font-semibold text-slate-700"
                        >
                          Complete Gate-Pass Discharge
                        </button>
                      </div>
                    </form>
                  </section>
                </>
              ) : (
                <EmptyState
                  title="Select an IPD admission"
                  description="Pick an admission on the left to manage bed transfers, nursing MAR, billing, TPA claims, and discharge."
                />
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
