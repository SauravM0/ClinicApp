"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  Download,
  FilePlus2,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Stethoscope,
  Trash2,
} from "lucide-react";
import { apiClient, ApiClientError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { isActionBlockedOffline } from "@/lib/offline-queue";
import { computeBmi, formatIstDateTime } from "@/lib/formatters";
import {
  buildWhatsAppDeepLink,
  calculateNews2,
  evaluateMedicationSafety,
  QUICK_OPD_DRUGS,
} from "@/lib/clinical-cds";
import { CLINICAL_TEMPLATES, CURATED_ICD10_CATALOG } from "@/lib/icd10-catalog";
import {
  ConflictModal,
  EmptyState,
  ErrorBanner,
  LoadingState,
} from "@/components/FeedbackStates";
import { PrintPreviewModal } from "@/components/PrintPreviewModal";
import type {
  AllergyStatus,
  ConsultationAllergy,
  ConsultationMedication,
  LabCriticalAlert,
  LabOrderRecord,
  VisitDetail,
  VisitSummary,
} from "@/lib/types";

export default function DoctorOpdPage() {
  const { context, isOnline, email } = useAuth();
  const [visits, setVisits] = useState<VisitSummary[]>([]);
  const [visitSearch, setVisitSearch] = useState("");
  const [openingVisit, setOpeningVisit] = useState(false);
  const [loadingVisits, setLoadingVisits] = useState(true);
  const [activeDetail, setActiveDetail] = useState<VisitDetail | null>(null);
  const [docId, setDocId] = useState<string | null>(null);
  const [docVersion, setDocVersion] = useState<number>(0);
  const [docSigned, setDocSigned] = useState<boolean>(false);
  const [reviewedHash, setReviewedHash] = useState<string>("");

  // Vitals
  const [heightCm, setHeightCm] = useState("168");
  const [weightKg, setWeightKg] = useState("70");
  const [bpSys, setBpSys] = useState("126");
  const [bpDia, setBpDia] = useState("82");
  const [spo2, setSpo2] = useState("98");
  const [tempF, setTempF] = useState("98.4");
  const [pulse, setPulse] = useState("76");
  const [rbs, setRbs] = useState("112");
  const [respRate, setRespRate] = useState("18");
  const [avpu, setAvpu] = useState<"A" | "V" | "P" | "U">("A");

  // Patient longitudinal context
  const [patientLabs, setPatientLabs] = useState<LabOrderRecord[]>([]);
  const [patientCritAlerts, setPatientCritAlerts] = useState<LabCriticalAlert[]>([]);

  // Consultation Draft Content
  const [complaintText, setComplaintText] = useState("");
  const [complaintDuration, setComplaintDuration] = useState("3 days");
  const [allergyStatus, setAllergyStatus] = useState<AllergyStatus>("NONE_REPORTED");
  const [allergies, setAllergies] = useState<ConsultationAllergy[]>([]);
  const [newAllergySubstance, setNewAllergySubstance] = useState("");
  const [assessment, setAssessment] = useState("");
  const [icdQuery, setIcdQuery] = useState("");
  const [language, setLanguage] = useState<"en" | "hi" | "mr">("en");
  const [followUpDate, setFollowUpDate] = useState("");
  const [followUpAdvice, setFollowUpAdvice] = useState("Monitor fasting glucose; report dizziness.");

  const [medications, setMedications] = useState<ConsultationMedication[]>([
    {
      display_name: "METFORMIN HYDROCHLORIDE 500mg SR (Tab)",
      dose: "500 mg",
      route: "ORAL",
      frequency: "1-0-1 After Food",
      duration: "30 days",
      instructions: "Take after breakfast and dinner",
    },
  ]);

  // Addenda
  const [addendumReason, setAddendumReason] = useState("");
  const [addendumNote, setAddendumNote] = useState("");
  const [addendaList, setAddendaList] = useState<
    Array<{ id: string; note: string; reason?: string; created_at: string }>
  >([]);

  const [conflictOpen, setConflictOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadVisits = useCallback(async () => {
    setLoadingVisits(true);
    try {
      const res = await apiClient.listVisits();
      setVisits(res);
    } catch (err) {
      setError(err);
    } finally {
      setLoadingVisits(false);
    }
  }, []);

  useEffect(() => {
    void loadVisits();
  }, [loadVisits, context?.branch_code]);

  const bmi = computeBmi(Number(heightCm), Number(weightKg));
  const criticalVitalAlert =
    Number(bpSys) >= 180 ||
    Number(bpDia) >= 120 ||
    Number(spo2) < 92 ||
    Number(rbs) < 70;

  const news2 = useMemo(
    () =>
      calculateNews2({
        rr: Number(respRate),
        spo2: Number(spo2),
        sbp: Number(bpSys),
        pulse: Number(pulse),
        tempF: Number(tempF),
        avpu,
      }),
    [respRate, spo2, bpSys, pulse, tempF, avpu]
  );

  const cdsAlerts = useMemo(
    () => evaluateMedicationSafety(medications, allergyStatus, allergies),
    [medications, allergyStatus, allergies]
  );

  const filteredIcd = useMemo(() => {
    const q = icdQuery.trim().toLowerCase();
    if (!q) return CURATED_ICD10_CATALOG.slice(0, 6);
    return CURATED_ICD10_CATALOG.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.display.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q)
    );
  }, [icdQuery]);

  async function openVisit(v: VisitSummary) {
    setError(null);
    setNotice(null);
    setOpeningVisit(true);
    try {
      if (v.state === "CHECKED_IN") {
        const w = await apiClient.transitionVisit(v.id, {
          expected_version: v.version,
          target_state: "WAITING_DOCTOR",
        });
        await apiClient.transitionVisit(w.id, {
          expected_version: w.version,
          target_state: "IN_CONSULT",
        });
      } else if (v.state === "WAITING_DOCTOR") {
        await apiClient.transitionVisit(v.id, {
          expected_version: v.version,
          target_state: "IN_CONSULT",
        });
      }

      const detail = await apiClient.getVisit(v.id);
      setActiveDetail(detail);
      setDocId(detail.document?.id ?? null);
      setDocVersion(detail.document?.current_version ?? 0);
      setDocSigned(detail.document?.status === "SIGNED" || Boolean(detail.draft?.signed));
      setReviewedHash(detail.draft?.content_hash ?? "");

      if (detail.draft?.content) {
        const c = detail.draft.content;
        setComplaintText(c.complaints?.[0]?.text ?? "");
        setComplaintDuration(c.complaints?.[0]?.duration_text ?? "");
        setAllergyStatus(c.allergy_status ?? "NONE_REPORTED");
        setAllergySafe(c.allergies ?? []);
        setAssessment(c.assessment ?? "");
        setLanguage(c.language ?? "en");
        if (c.medications?.length) setMedications(c.medications);
        setFollowUpDate(c.follow_up?.date ?? "");
        setFollowUpAdvice(c.follow_up?.instructions ?? "");
      }
      const [lRes, caRes] = await Promise.allSettled([
        apiClient.listLabOrders(detail.patient_id),
        apiClient.listLabCriticalAlerts(detail.patient_id),
      ]);
      setPatientLabs(lRes.status === "fulfilled" ? lRes.value : []);
      setPatientCritAlerts(caRes.status === "fulfilled" ? caRes.value : []);
      await loadVisits();
    } catch (err) {
      setError(err);
    } finally {
      setOpeningVisit(false);
    }
  }

  function setAllergySafe(list: ConsultationAllergy[]) {
    setAllergies(list);
  }

  async function handleSaveDraft() {
    if (!activeDetail) return;
    if (allergyStatus === "KNOWN" && allergies.length === 0) {
      setError(
        new Error("API rule: KNOWN allergy_status requires at least one allergy entry.")
      );
      return;
    }
    setError(null);
    setNotice(null);
    const now = new Date().toISOString();
    try {
      const res = await apiClient.saveConsultationDraft(activeDetail.id, {
        expected_version: docVersion,
        complaints: complaintText.trim()
          ? [{ text: complaintText.trim(), duration_text: complaintDuration.trim() || undefined }]
          : [],
        observations: [
          { code: "BP_SYS", value: bpSys, unit: "mmHg", observed_at: now },
          { code: "BP_DIA", value: bpDia, unit: "mmHg", observed_at: now },
          { code: "SPO2", value: spo2, unit: "%", observed_at: now },
          { code: "TEMP", value: tempF, unit: "degF", observed_at: now },
          { code: "PULSE", value: pulse, unit: "bpm", observed_at: now },
          { code: "RBS", value: rbs, unit: "mg/dL", observed_at: now },
          { code: "WEIGHT", value: weightKg, unit: "kg", observed_at: now },
          { code: "HEIGHT", value: heightCm, unit: "cm", observed_at: now },
          { code: "RR", value: respRate, unit: "/min", observed_at: now },
          { code: "AVPU", value: avpu, unit: "scale", observed_at: now },
        ],
        allergy_status: allergyStatus,
        allergies: allergyStatus === "KNOWN" ? allergies : [],
        assessment: assessment.trim() || undefined,
        medications: medications.filter((m) => m.display_name.trim()),
        follow_up:
          followUpDate || followUpAdvice.trim()
            ? {
                date: followUpDate || undefined,
                instructions: followUpAdvice.trim() || undefined,
              }
            : undefined,
        language,
      });

      setDocId(res.id);
      setDocVersion(res.version);
      setReviewedHash(res.content_hash);
      setNotice(`Draft v${res.version} saved (hash: ${res.content_hash.slice(0, 12)}...).`);
      const refreshed = await apiClient.getVisit(activeDetail.id);
      setActiveDetail(refreshed);
      if (refreshed.document?.id) setDocId(refreshed.document.id);
    } catch (err) {
      if (err instanceof ApiClientError && err.isVersionConflict) {
        setConflictOpen(true);
      } else {
        setError(err);
      }
    }
  }

  async function handleSignDocument() {
    const offlineCheck = isActionBlockedOffline(isOnline, "SIGN_PRESCRIPTION");
    if (offlineCheck.blocked) {
      setError(new Error(offlineCheck.message));
      return;
    }
    if (!docId || !reviewedHash || docVersion < 1) {
      setError(new Error("Save the consultation draft before signing."));
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const signed = await apiClient.signClinicalDocument(docId, {
        expected_version: docVersion,
        reviewed_content_hash: reviewedHash,
      });
      setDocSigned(true);
      setDocVersion(signed.version);
      setReviewedHash(signed.content_hash);
      if (activeDetail) {
        await apiClient.transitionVisit(activeDetail.id, {
          expected_version: activeDetail.version,
          target_state: "COMPLETED",
        });
        const refreshed = await apiClient.getVisit(activeDetail.id);
        setActiveDetail(refreshed);
      }
      setNotice(`Clinical document SIGNED & LOCKED (v${signed.version}).`);
      await loadVisits();
    } catch (err) {
      if (err instanceof ApiClientError && err.isVersionConflict) {
        setConflictOpen(true);
      } else {
        setError(err);
      }
    }
  }

  async function handleDownloadServerPdf() {
    if (!docId || !docSigned || docVersion < 1) return;
    setError(null);
    try {
      const blob = await apiClient.downloadSignedPdf(docId, docVersion);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `prescription-${docId}-v${docVersion}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err);
    }
  }

  async function handleAddAddendum(e: React.FormEvent) {
    e.preventDefault();
    if (!docId || !addendumNote.trim()) return;
    setError(null);
    try {
      const res = await apiClient.addClinicalAddendum(docId, {
        note: addendumNote.trim(),
        reason: addendumReason.trim() || undefined,
      });
      setAddendaList((prev) => [res, ...prev]);
      setAddendumNote("");
      setAddendumReason("");
      setNotice("Append-only clinical addendum recorded.");
    } catch (err) {
      setError(err);
    }
  }

  function applyTemplate(tplId: string) {
    const tpl = CLINICAL_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    setComplaintText(tpl.subjective);
    setAssessment(`${tpl.defaultIcd10} — ${tpl.assessment}`);
    setFollowUpAdvice(tpl.plan);
    setMedications(
      tpl.suggestedRx.map((r) => ({
        display_name: r.display,
        dose: r.dose,
        route: r.route,
        frequency: r.frequency,
        duration: `${r.duration_days} days`,
        instructions: tpl.plan.slice(0, 120),
      }))
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Doctor OPD Console</h1>
          <p className="text-xs text-slate-600">
            Vitals • ICD-10 • SOAP Draft (`PUT /visits/&#123;id&#125;/draft`) • SHA-256 Sign •
            Backend PDF & Print View
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadVisits()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh Queue
          </button>
          {docSigned ? (
            <button
              type="button"
              onClick={() => void handleDownloadServerPdf()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Server Rx PDF
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setPrintOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            Print Preview
          </button>
        </div>
      </div>

      {/* Persistent Safety Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs ${
          criticalVitalAlert
            ? "border-rose-300 bg-rose-50 text-rose-950"
            : "border-amber-200 bg-amber-50 text-amber-950"
        }`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-bold">SAFETY BANNER:</span>
          <span>
            Allergy Status: <strong>{allergyStatus}</strong>
            {allergies.length > 0 ? ` (${allergies.map((a) => a.substance).join(", ")})` : ""}
          </span>
          {criticalVitalAlert ? (
            <span className="inline-flex items-center gap-1 rounded bg-rose-700 px-2 py-0.5 font-semibold text-white">
              <AlertOctagon className="h-3.5 w-3.5" aria-hidden="true" />
              CRITICAL VITALS DETECTED
            </span>
          ) : null}
        </div>
        {docSigned ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-700 px-2.5 py-0.5 font-semibold text-white">
            <Lock className="h-3 w-3" aria-hidden="true" />
            SIGNED_LOCKED (v{docVersion})
          </span>
        ) : null}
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
        {/* Left: OPD Queue */}
        <aside className="rounded-xl border border-slate-200 bg-white p-4 xl:col-span-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Stethoscope className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Today&apos;s Visits ({visits.length})
            </h2>
          </div>
          <input
            type="search"
            value={visitSearch}
            onChange={(e) => setVisitSearch(e.target.value)}
            placeholder="Search token, patient, UHID..."
            aria-label="Filter OPD visits"
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          {loadingVisits ? (
            <LoadingState label="Loading OPD visits..." />
          ) : visits.length === 0 ? (
            <EmptyState
              title="No OPD visits today"
              description="Check in a patient on Reception to begin consultation."
            />
          ) : (
            (() => {
              const q = visitSearch.trim().toLowerCase();
              const matched = q
                ? visits.filter(
                    (v) =>
                      String(v.token_no).includes(q) ||
                      (v.patient_name || "").toLowerCase().includes(q) ||
                      (v.uhid || "").toLowerCase().includes(q)
                  )
                : visits;
              const visible = matched.slice(0, 80);
              return (
                <div className="space-y-2 max-h-[70vh] overflow-y-auto pr-1">
                  {matched.length > visible.length ? (
                    <p className="rounded bg-slate-50 px-2 py-1 text-[10px] text-slate-600">
                      Showing top {visible.length} of {matched.length} visits
                    </p>
                  ) : null}
                  {visible.map((v) => (
                    <div
                      key={v.id}
                      className={`rounded-lg border p-2.5 text-xs ${
                        activeDetail?.id === v.id
                          ? "border-teal-500 bg-teal-50/60"
                          : "border-slate-200"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-slate-900">#{v.token_no}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px]">
                          {v.state}
                        </span>
                      </div>
                      <p className="mt-1 font-medium text-slate-800">{v.patient_name || "Patient"}</p>
                      <p className="font-mono text-[10px] text-slate-500">{v.uhid || "—"}</p>
                      <button
                        type="button"
                        disabled={openingVisit}
                        onClick={() => void openVisit(v)}
                        className="mt-2 w-full rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                      >
                        Open Consultation
                      </button>
                    </div>
                  ))}
                </div>
              );
            })()
          )}
        </aside>

        {/* Right: Clinical Cockpit */}
        <div className="space-y-5 xl:col-span-9">
          {activeDetail ? (
            <section className="rounded-xl border border-teal-200 bg-teal-50/40 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800">
                    Active Patient Context & Longitudinal Labs
                  </span>
                  <h2 className="text-sm font-bold text-slate-900">
                    {activeDetail.patient_name || "Patient"} ({activeDetail.uhid || "—"}) • Token #
                    {activeDetail.token_no} ({activeDetail.state})
                  </h2>
                </div>
                {docSigned ? (
                  <a
                    href={buildWhatsAppDeepLink(
                      undefined,
                      `Namaste ${activeDetail.patient_name || ""}, your consultation Rx (Visit Token #${activeDetail.token_no}) with ${activeDetail.doctor_name || "Doctor"} is ready. Follow-up: ${followUpDate || "as advised"}.`
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-400 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100"
                  >
                    WhatsApp Follow-Up Draft
                  </a>
                ) : null}
              </div>

              {patientCritAlerts.length > 0 ? (
                <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                  <strong>Critical Lab Alerts ({patientCritAlerts.length}):</strong>{" "}
                  {patientCritAlerts.map((a) => `${a.test_code}: ${a.result_value ?? ""}`).join(" • ")}
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2 text-[11px]">
                {patientLabs.length === 0 ? (
                  <span className="text-slate-600">No prior diagnostic orders recorded for this patient.</span>
                ) : (
                  patientLabs.slice(0, 6).map((lo) => (
                    <span
                      key={lo.id}
                      className={`rounded border px-2 py-0.5 font-mono ${
                        lo.is_critical
                          ? "border-rose-300 bg-rose-50 text-rose-900 font-bold"
                          : "border-slate-200 bg-white text-slate-800"
                      }`}
                    >
                      {lo.test_code}: {lo.result_value ?? lo.result_text ?? lo.status} {lo.unit || ""}
                    </span>
                  ))
                )}
              </div>
            </section>
          ) : null}

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">Clinical Templates</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {CLINICAL_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    disabled={docSigned}
                    onClick={() => applyTemplate(tpl.id)}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 hover:border-teal-500 hover:bg-teal-50 disabled:opacity-50"
                  >
                    {tpl.name}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Vitals */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Vitals Observations & NEWS2 Acuity
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  aria-label="NEWS2 acuity badge"
                  className={`rounded px-2 py-0.5 font-mono text-xs font-bold ${
                    news2.band === "HIGH"
                      ? "bg-rose-100 text-rose-900"
                      : news2.band === "MEDIUM" || news2.band === "LOW_MEDIUM"
                        ? "bg-amber-100 text-amber-900"
                        : "bg-emerald-100 text-emerald-900"
                  }`}
                >
                  NEWS2: {news2.score} ({news2.band})
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                  Auto-BMI: {bmi} kg/m²
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              {[
                { label: "Height (cm)", val: heightCm, set: setHeightCm },
                { label: "Weight (kg)", val: weightKg, set: setWeightKg },
                { label: "BP Sys (mmHg)", val: bpSys, set: setBpSys },
                { label: "BP Dia (mmHg)", val: bpDia, set: setBpDia },
                { label: "SpO2 (%)", val: spo2, set: setSpo2 },
                { label: "Temp (°F)", val: tempF, set: setTempF },
                { label: "Pulse (bpm)", val: pulse, set: setPulse },
                { label: "RBS (mg/dL)", val: rbs, set: setRbs },
                { label: "Resp Rate (/m)", val: respRate, set: setRespRate },
              ].map((f) => (
                <div key={f.label}>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    {f.label}
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    disabled={docSigned}
                    value={f.val}
                    onChange={(e) => f.set(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
              ))}
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Consciousness (AVPU)
                </label>
                <select
                  aria-label="Consciousness AVPU"
                  disabled={docSigned}
                  value={avpu}
                  onChange={(e) => setAvpu(e.target.value as "A" | "V" | "P" | "U")}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                >
                  <option value="A">A — Alert</option>
                  <option value="V">V — Voice</option>
                  <option value="P">P — Pain</option>
                  <option value="U">U — Unresponsive</option>
                </select>
              </div>
            </div>
          </section>

          {/* Complaints, Allergies, ICD-10 Assessment */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Complaints, Allergies & Assessment
              </h2>
              {activeDetail ? (
                <span className="font-mono text-[11px] text-slate-500">
                  visit:{activeDetail.id.slice(0, 8)} • doc v{docVersion}
                </span>
              ) : null}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Chief Complaint
                </label>
                <input
                  type="text"
                  disabled={docSigned}
                  value={complaintText}
                  onChange={(e) => setComplaintText(e.target.value)}
                  placeholder="e.g., Fever and cough"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Duration</label>
                <input
                  type="text"
                  disabled={docSigned}
                  value={complaintDuration}
                  onChange={(e) => setComplaintDuration(e.target.value)}
                  placeholder="e.g., 3 days"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Allergy Status (`allergy_status`)
                </label>
                <select
                  aria-label="Allergy status"
                  disabled={docSigned}
                  value={allergyStatus}
                  onChange={(e) => setAllergyStatus(e.target.value as AllergyStatus)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                >
                  <option value="UNKNOWN">UNKNOWN</option>
                  <option value="NONE_REPORTED">NONE_REPORTED</option>
                  <option value="KNOWN">KNOWN (requires ≥1 allergy)</option>
                </select>
              </div>
              {allergyStatus === "KNOWN" ? (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Add Allergy Substance
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      disabled={docSigned}
                      value={newAllergySubstance}
                      onChange={(e) => setNewAllergySubstance(e.target.value)}
                      placeholder="e.g., Penicillin"
                      className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                    />
                    <button
                      type="button"
                      disabled={docSigned}
                      onClick={() => {
                        if (!newAllergySubstance.trim()) return;
                        setAllergies((prev) => [
                          ...prev,
                          { substance: newAllergySubstance.trim(), severity: "SEVERE" },
                        ]);
                        setNewAllergySubstance("");
                      }}
                      className="rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white"
                    >
                      Add
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Clinical Assessment / ICD-10 Diagnosis
              </label>
              <textarea
                rows={2}
                disabled={docSigned}
                value={assessment}
                onChange={(e) => setAssessment(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Search className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <input
                  type="text"
                  value={icdQuery}
                  onChange={(e) => setIcdQuery(e.target.value)}
                  placeholder="Search ICD-10 code to insert into assessment..."
                  aria-label="Search ICD-10 codes"
                  className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {filteredIcd.map((code) => (
                  <button
                    key={code.code}
                    type="button"
                    disabled={docSigned}
                    onClick={() =>
                      setAssessment((prev) =>
                        prev ? `${prev}; ${code.code} (${code.display})` : `${code.code} (${code.display})`
                      )
                    }
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] hover:border-teal-500 disabled:opacity-50"
                  >
                    <strong className="font-mono text-teal-800">{code.code}</strong> {code.display}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Medications & Sign */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                e-Prescription Medications (`medications[]`)
              </h2>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Prescription output language"
                  disabled={docSigned}
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as "en" | "hi" | "mr")}
                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                >
                  <option value="en">English (en)</option>
                  <option value="hi">Hindi (hi)</option>
                  <option value="mr">Marathi (mr)</option>
                </select>
                <button
                  type="button"
                  disabled={docSigned}
                  onClick={() =>
                    setMedications((prev) => [
                      ...prev,
                      {
                        display_name: "",
                        dose: "",
                        route: "ORAL",
                        frequency: "1-0-1",
                        duration: "7 days",
                        instructions: "",
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add Drug
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
              <span className="text-[11px] font-semibold text-slate-600">Quick Rx Favorites:</span>
              {QUICK_OPD_DRUGS.map((qd) => (
                <button
                  key={qd.display_name}
                  type="button"
                  disabled={docSigned}
                  onClick={() => setMedications((prev) => [...prev, { ...qd }])}
                  className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 hover:border-teal-500 disabled:opacity-50"
                >
                  + {qd.display_name.split(" (")[0]}
                </button>
              ))}
            </div>

            {cdsAlerts.length > 0 ? (
              <div
                role="alert"
                aria-label="Clinical decision support alerts"
                className="space-y-1.5 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs"
              >
                <p className="font-bold text-rose-900">
                  Clinical Decision Support Alerts ({cdsAlerts.length})
                </p>
                {cdsAlerts.map((al) => (
                  <div
                    key={al.id}
                    className="rounded border border-rose-200 bg-white/90 px-2.5 py-1.5 text-rose-950"
                  >
                    <span className="mr-1.5 rounded bg-rose-700 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                      {al.severity}
                    </span>
                    <strong>{al.title}:</strong> {al.detail}
                  </div>
                ))}
              </div>
            ) : null}

            <div className="space-y-2">
              {medications.map((m, idx) => (
                <div
                  key={idx}
                  className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 sm:grid-cols-12"
                >
                  <input
                    type="text"
                    disabled={docSigned}
                    placeholder="Display Name (Generic + Brand)"
                    value={m.display_name}
                    onChange={(e) => {
                      const copy = [...medications];
                      copy[idx] = { ...copy[idx], display_name: e.target.value };
                      setMedications(copy);
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs sm:col-span-4"
                  />
                  <input
                    type="text"
                    disabled={docSigned}
                    placeholder="Dose"
                    value={m.dose}
                    onChange={(e) => {
                      const copy = [...medications];
                      copy[idx] = { ...copy[idx], dose: e.target.value };
                      setMedications(copy);
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs sm:col-span-2"
                  />
                  <input
                    type="text"
                    disabled={docSigned}
                    placeholder="Route"
                    value={m.route}
                    onChange={(e) => {
                      const copy = [...medications];
                      copy[idx] = { ...copy[idx], route: e.target.value };
                      setMedications(copy);
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs sm:col-span-1"
                  />
                  <input
                    type="text"
                    disabled={docSigned}
                    placeholder="Frequency"
                    value={m.frequency}
                    onChange={(e) => {
                      const copy = [...medications];
                      copy[idx] = { ...copy[idx], frequency: e.target.value };
                      setMedications(copy);
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs sm:col-span-2"
                  />
                  <input
                    type="text"
                    disabled={docSigned}
                    placeholder="Duration"
                    value={m.duration}
                    onChange={(e) => {
                      const copy = [...medications];
                      copy[idx] = { ...copy[idx], duration: e.target.value };
                      setMedications(copy);
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs sm:col-span-2"
                  />
                  <button
                    type="button"
                    disabled={docSigned}
                    onClick={() => setMedications((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remove drug"
                    className="flex items-center justify-center rounded border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-40 sm:col-span-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              <input
                type="date"
                disabled={docSigned}
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
                aria-label="Follow-up date"
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                disabled={docSigned}
                value={followUpAdvice}
                onChange={(e) => setFollowUpAdvice(e.target.value)}
                placeholder="Follow-up instructions"
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs sm:col-span-2"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={!activeDetail || openingVisit || docSigned || activeDetail.state !== "IN_CONSULT"}
                onClick={() => void handleSaveDraft()}
                className="rounded-lg border border-teal-700 px-4 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
              >
                Save Consultation Draft (expected v{docVersion})
              </button>
              <button
                type="button"
                disabled={!docId || !reviewedHash || docSigned}
                onClick={() => void handleSignDocument()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Sign & Lock Clinical Document
              </button>
            </div>
          </section>

          {docId && docSigned ? (
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FilePlus2 className="h-4 w-4 text-teal-700" aria-hidden="true" />
                Append-Only Clinical Addendum (`POST /clinical-documents/&#123;id&#125;/addendum`)
              </h2>
              <form onSubmit={(e) => void handleAddAddendum(e)} className="grid gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={addendumReason}
                  onChange={(e) => setAddendumReason(e.target.value)}
                  placeholder="Reason (optional)"
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
                <input
                  type="text"
                  required
                  value={addendumNote}
                  onChange={(e) => setAddendumNote(e.target.value)}
                  placeholder="Addendum note..."
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Append Addendum
                </button>
              </form>
              {addendaList.length > 0 ? (
                <ul className="space-y-1 text-xs text-slate-700">
                  {addendaList.map((a) => (
                    <li key={a.id} className="rounded bg-slate-50 px-3 py-1.5">
                      <strong>{a.reason || "Addendum"}:</strong> {a.note}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </div>
      </div>

      <ConflictModal
        open={conflictOpen}
        description="Draft version mismatch (409). Reload the latest visit detail before saving or signing."
        onClose={() => setConflictOpen(false)}
        onReloadLatest={() => {
          setConflictOpen(false);
          if (activeDetail) void openVisit(activeDetail);
        }}
      />

      <PrintPreviewModal
        open={printOpen}
        title="e-Prescription Print View (Devanagari Ready)"
        onClose={() => setPrintOpen(false)}
      >
        <div className="space-y-4 text-xs">
          <div className="flex items-start justify-between border-b-2 border-teal-800 pb-3">
            <div>
              <h2 className="text-lg font-bold text-teal-900">
                {context?.clinic || "Clinic"} — {context?.branch || "Branch"}
              </h2>
              <p className="text-slate-600">
                Consultant: {activeDetail?.doctor_name || email || "Doctor"}
              </p>
            </div>
            <div className="text-right text-slate-600">
              <p>Date (IST): {formatIstDateTime(new Date().toISOString())}</p>
              <p>Token: #{activeDetail?.token_no ?? "—"}</p>
              <p>Status: {docSigned ? "SIGNED_LOCKED" : "DRAFT"}</p>
            </div>
          </div>

          <div className="rounded bg-slate-50 p-3">
            <p>
              <strong>Patient:</strong> {activeDetail?.patient_name || "—"} (
              {activeDetail?.uhid || "—"})
            </p>
            <p>
              <strong>Vitals:</strong> BP {bpSys}/{bpDia} mmHg • SpO2 {spo2}% • BMI {bmi}
            </p>
            <p>
              <strong>Assessment:</strong> {assessment || "—"}
            </p>
          </div>

          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-slate-300 text-left">
                <th className="py-1.5">Medication</th>
                <th className="py-1.5">Dose / Frequency</th>
                <th className="py-1.5">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {medications.map((m, i) => (
                <tr key={i}>
                  <td className="py-2 font-semibold">
                    {m.display_name}
                    <span className="block font-normal text-slate-600">
                      {language === "mr"
                        ? "सकाळी - दुपारी - रात्री (जेवणानंतर)"
                        : language === "hi"
                          ? "सुबह - दोपहर - रात (भोजन के बाद)"
                          : m.instructions || "As directed"}
                    </span>
                  </td>
                  <td className="py-2">
                    {m.dose} • {m.frequency} ({m.route})
                  </td>
                  <td className="py-2">{m.duration}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {reviewedHash ? (
            <p className="border-t border-slate-200 pt-2 font-mono text-[10px] text-slate-500">
              SHA-256 Content Hash: {reviewedHash}
            </p>
          ) : null}
        </div>
      </PrintPreviewModal>
    </div>
  );
}
