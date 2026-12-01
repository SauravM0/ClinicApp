"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  FileLock2,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { formatIstDateTime } from "@/lib/formatters";
import { EmptyState, ErrorBanner, LoadingState } from "@/components/FeedbackStates";
import { CapabilityBadge } from "@/components/CapabilityBadge";
import type {
  AuditEventRecord,
  IntegrationCapability,
  PatientRecord,
} from "@/lib/types";

const NOTICE_COPY: Record<"en" | "hi" | "mr", string> = {
  en: "Itemized DPDP Notice: Consent is purpose-specific (ABDM_M2, RX_DELIVERY, APPOINTMENT_REMINDER). Withdrawal stops optional future processing while statutory retention (NMC/CEA 3–5y, PCPNDT 2y, MLC 10y) remains enforced.",
  hi: "डीपीडीपी सूचना: सहमति उद्देश्य-विशिष्ट है (ABDM_M2, RX_DELIVERY, APPOINTMENT_REMINDER)। सहमति वापस लेने से भविष्य की वैकल्पिक प्रक्रिया रुक जाएगी, जबकि वैधानिक रिकॉर्ड संरक्षण लागू रहेगा।",
  mr: "डीपीडीपी सूचना: संमती उद्देश-निहाय आहे (ABDM_M2, RX_DELIVERY, APPOINTMENT_REMINDER). संमती मागे घेतल्यास भविष्यातील ऐच्छिक प्रक्रिया थांबेल, परंतु वैधानिक वैद्यकीय नोंदी जतन केल्या जातील.",
};

const SYSTEM_CAPABILITIES: IntegrationCapability[] = [
  {
    system: "ABDM M1 (ABHA Capture & Scan/Share)",
    profile: "NRCeS / ABHA Demographic Capture",
    status: "LOCAL_CAPTURE",
    verified_at: null,
  },
  {
    system: "ABDM M2 (HIP Care Context + Fidelius)",
    profile: "NRCeS R4 + Curve25519/AES-GCM",
    status: "SANDBOX_VALIDATED",
    verified_at: null,
  },
  {
    system: "ABDM NHCX (Cashless Claims)",
    profile: "FHIR Claim / ClaimResponse / PaymentNotice",
    status: "SANDBOX_VALIDATED",
    verified_at: null,
  },
];

export default function ComplianceCapabilitiesPage() {
  const { context } = useAuth();
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventRecord[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(true);

  // Consent Form (POST /patient-consents)
  const [patientId, setPatientId] = useState("");
  const [purpose, setPurpose] = useState<"ABDM_M2" | "RX_DELIVERY" | "APPOINTMENT_REMINDER">(
    "RX_DELIVERY"
  );
  const [channel, setChannel] = useState<"ABDM" | "WHATSAPP">("WHATSAPP");
  const [language, setLanguage] = useState<"en" | "hi" | "mr">("en");
  const [activeDecision, setActiveDecision] = useState(true);
  const [artefactId, setArtefactId] = useState("");

  // Guardian Link (POST /patient-guardian-links)
  const [guardianId, setGuardianId] = useState("");
  const [dependentId, setDependentId] = useState("");
  const [relation, setRelation] = useState("PARENT");
  const [vpcVerified, setVpcVerified] = useState(false);

  // WhatsApp Outbox (POST /outbox/whatsapp)
  const [waTemplate, setWaTemplate] = useState<"opd_rx" | "appointment_reminder">("opd_rx");

  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadCompliance = useCallback(async () => {
    setLoadingAudit(true);
    setError(null);
    const [pRes, aRes] = await Promise.allSettled([
      apiClient.searchPatients(),
      apiClient.auditEvents(),
    ]);
    if (pRes.status === "fulfilled") {
      setPatients(pRes.value);
      if (pRes.value[0] && !patientId) {
        setPatientId(pRes.value[0].id);
        setGuardianId(pRes.value[0].id);
        setDependentId(pRes.value[1]?.id || pRes.value[0].id);
      }
    }
    if (aRes.status === "fulfilled") {
      setAuditEvents(aRes.value);
    }
    setLoadingAudit(false);
  }, [patientId]);

  useEffect(() => {
    void loadCompliance();
  }, [loadCompliance, context?.branch_code]);

  async function handleSubmitConsent(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiClient.recordConsent({
        patient_id: patientId,
        purpose,
        channel,
        language,
        active: activeDecision,
        consent_artefact_id: artefactId.trim() || undefined,
      });
      setNotice(
        `Consent ${activeDecision ? "GRANTED" : "WITHDRAWN"} recorded for ${purpose} (${channel}).`
      );
      await loadCompliance();
    } catch (err) {
      setError(err);
    }
  }

  async function handleGuardianLink(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.recordGuardianLink({
        guardian_patient_id: guardianId,
        dependent_patient_id: dependentId,
        relation: relation.trim(),
        vpc_verified: vpcVerified,
      });
      setNotice("Guardian link recorded in DPDP ledger.");
      await loadCompliance();
    } catch (err) {
      setError(err);
    }
  }

  async function handleEnqueueWhatsapp() {
    if (!patientId) return;
    setError(null);
    try {
      await apiClient.enqueueWhatsapp({
        patient_id: patientId,
        purpose: waTemplate === "opd_rx" ? "RX_DELIVERY" : "APPOINTMENT_REMINDER",
        template: waTemplate,
        language,
        payload: { link_only: true },
      });
      setNotice("Enqueued neutral WhatsApp outbox event (consent rechecked at send time).");
      await loadCompliance();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            DPDP Consents, Guardian Links, Audit Log & Integration Capabilities
          </h1>
          <p className="text-xs text-slate-600">
            Branch: <strong>{context?.branch ?? "—"}</strong> • Immutable `audit_event` •
            Capability Registry
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadCompliance()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh Audit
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

      {/* Integration Capabilities */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Integration Capability Registry
          </h2>
          <span className="text-[11px] text-slate-500">
            No live ABDM/NHCX production certification is claimed without NHA evidence.
          </span>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {SYSTEM_CAPABILITIES.map((cap) => (
            <div
              key={cap.system}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2"
            >
              <p className="text-xs font-bold text-slate-900">{cap.system}</p>
              <p className="text-[11px] text-slate-600">{cap.profile}</p>
              <CapabilityBadge status={cap.status} showDescription />
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Consent + Guardian + WhatsApp Outbox */}
        <div className="space-y-5 lg:col-span-6">
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FileLock2 className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Record Consent Grant / Withdrawal (`POST /patient-consents`)
            </h2>
            <div className="rounded-lg border border-teal-200 bg-teal-50/60 p-3 text-xs text-teal-950">
              {NOTICE_COPY[language]}
            </div>
            <form onSubmit={(e) => void handleSubmitConsent(e)} className="space-y-2.5 text-xs">
              <select
                aria-label="Consent patient"
                value={patientId}
                onChange={(e) => setPatientId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.uhid})
                  </option>
                ))}
              </select>
              <div className="grid gap-2 sm:grid-cols-3">
                <select
                  aria-label="Consent purpose"
                  value={purpose}
                  onChange={(e) =>
                    setPurpose(
                      e.target.value as "ABDM_M2" | "RX_DELIVERY" | "APPOINTMENT_REMINDER"
                    )
                  }
                  className="rounded-lg border border-slate-300 px-2 py-1.5"
                >
                  <option value="RX_DELIVERY">RX_DELIVERY</option>
                  <option value="APPOINTMENT_REMINDER">APPOINTMENT_REMINDER</option>
                  <option value="ABDM_M2">ABDM_M2</option>
                </select>
                <select
                  aria-label="Consent channel"
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as "ABDM" | "WHATSAPP")}
                  className="rounded-lg border border-slate-300 px-2 py-1.5"
                >
                  <option value="WHATSAPP">WHATSAPP</option>
                  <option value="ABDM">ABDM</option>
                </select>
                <select
                  aria-label="Consent language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as "en" | "hi" | "mr")}
                  className="rounded-lg border border-slate-300 px-2 py-1.5"
                >
                  <option value="en">en</option>
                  <option value="hi">hi</option>
                  <option value="mr">mr</option>
                </select>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <select
                  aria-label="Consent decision"
                  value={activeDecision ? "GRANT" : "WITHDRAW"}
                  onChange={(e) => setActiveDecision(e.target.value === "GRANT")}
                  className="rounded-lg border border-slate-300 px-2 py-1.5"
                >
                  <option value="GRANT">GRANT (active: true)</option>
                  <option value="WITHDRAW">WITHDRAW (active: false)</option>
                </select>
                <input
                  type="text"
                  value={artefactId}
                  onChange={(e) => setArtefactId(e.target.value)}
                  placeholder="Optional ABDM consent_artefact_id"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <button
                type="submit"
                disabled={!patientId}
                className="w-full rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                Append Consent Event
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Users className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Guardian Link (`POST /patient-guardian-links`) & WhatsApp Outbox
            </h2>
            <form onSubmit={(e) => void handleGuardianLink(e)} className="space-y-2 text-xs">
              <div className="grid gap-2 sm:grid-cols-2">
                <select
                  aria-label="Guardian patient"
                  value={guardianId}
                  onChange={(e) => setGuardianId(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1.5"
                >
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      Guardian: {p.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Dependent patient"
                  value={dependentId}
                  onChange={(e) => setDependentId(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1.5"
                >
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      Dependent: {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="text"
                  value={relation}
                  onChange={(e) => setRelation(e.target.value)}
                  placeholder="Relation"
                  className="w-32 rounded border border-slate-300 px-2 py-1"
                />
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={vpcVerified}
                    onChange={(e) => setVpcVerified(e.target.checked)}
                  />
                  VPC Evidence Verified (`vpc_verified`)
                </label>
                <button
                  type="submit"
                  className="rounded bg-slate-900 px-3 py-1 font-semibold text-white"
                >
                  Link Guardian
                </button>
              </div>
            </form>

            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
              <select
                aria-label="WhatsApp template"
                value={waTemplate}
                onChange={(e) =>
                  setWaTemplate(e.target.value as "opd_rx" | "appointment_reminder")
                }
                className="rounded border border-slate-300 px-2 py-1.5"
              >
                <option value="opd_rx">opd_rx</option>
                <option value="appointment_reminder">appointment_reminder</option>
              </select>
              <button
                type="button"
                disabled={!patientId}
                onClick={() => void handleEnqueueWhatsapp()}
                className="inline-flex items-center gap-1 rounded bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                Queue Neutral WhatsApp Outbox
              </button>
            </div>
          </section>
        </div>

        {/* Access Audit History */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 lg:col-span-6">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Eye className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Immutable Audit History (`GET /audit`)
          </h2>
          {loadingAudit ? (
            <LoadingState label="Loading branch audit log..." />
          ) : auditEvents.length === 0 ? (
            <EmptyState
              title="No audit events returned"
              description="Audit events appear here as staff perform clinical, billing, and consent actions."
            />
          ) : (
            <ul className="max-h-[34rem] divide-y divide-slate-100 overflow-y-auto text-xs">
              {auditEvents.map((ev) => (
                <li key={ev.id} className="py-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-slate-900">
                      {ev.event_type}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {formatIstDateTime(ev.occurred_at)}
                    </span>
                  </div>
                  <p className="font-mono text-[10px] text-slate-600">
                    Role: {ev.actor_role || "—"} • Resource: {ev.resource_type || "—"} (
                    {ev.resource_id?.slice(0, 8) || "—"})
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
