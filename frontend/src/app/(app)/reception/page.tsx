"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CalendarPlus,
  CheckCircle2,
  FileCode2,
  RefreshCw,
  Search,
  UserCheck,
  UserPlus,
} from "lucide-react";
import { apiClient, newIdempotencyKey } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import {
  buildWhatsAppDeepLink,
  maskAbhaNumber,
  maskPhoneNumber,
} from "@/lib/clinical-cds";
import { formatIstDateTime } from "@/lib/formatters";
import { PrintPreviewModal } from "@/components/PrintPreviewModal";
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
} from "@/components/FeedbackStates";
import type {
  Appointment,
  DobPrecision,
  DoctorOption,
  Gender,
  PatientRecord,
  VisitState,
  VisitSummary,
} from "@/lib/types";

export default function ReceptionPage() {
  const { context, isOnline, privacyMasked } = useAuth();
  const [searchQuery, setSearchQuery] = useState("");
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedPatient, setSelectedPatient] = useState<PatientRecord | null>(null);
  const [decryptedDetail, setDecryptedDetail] = useState<PatientRecord | null>(null);
  const [fhirJson, setFhirJson] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<PatientRecord[]>([]);

  // Registration Form (POST /patients)
  const [name, setName] = useState("");
  const [dob, setDob] = useState("");
  const [dobPrecision, setDobPrecision] = useState<DobPrecision>("EXACT");
  const [gender, setGender] = useState<Gender>("female");
  const [phone, setPhone] = useState("");
  const [abha, setAbha] = useState("");
  const [temporary, setTemporary] = useState(false);
  const [regIdemKey, setRegIdemKey] = useState(() => newIdempotencyKey());
  const [registering, setRegistering] = useState(false);

  // Doctors, Appointments & Check-in
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState("");
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [slotOffsetMin, setSlotOffsetMin] = useState(5);

  // Live Visits Queue
  const [visits, setVisits] = useState<VisitSummary[]>([]);
  const [visitSearch, setVisitSearch] = useState("");
  const [stateFilter, setStateFilter] = useState<string>("ALL");
  const [loadingVisits, setLoadingVisits] = useState(true);
  const [reassignDoctorId, setReassignDoctorId] = useState<Record<string, string>>({});

  const computeNextFreeOffset = useCallback((appts: Appointment[], doctorId: string) => {
    const now = Date.now();
    let maxEnd = now + 5 * 60_000;
    for (const a of appts) {
      if (a.doctor_id === doctorId && a.status !== "CANCELLED") {
        const ends = Date.parse(a.ends_at);
        if (Number.isFinite(ends) && ends + 60_000 > maxEnd) {
          maxEnd = ends + 60_000;
        }
      }
    }
    return Math.max(5, Math.ceil((maxEnd - now) / 60_000));
  }, []);

  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [slipVisit, setSlipVisit] = useState<VisitSummary | null>(null);

  const loadWorkspace = useCallback(async () => {
    setLoadingVisits(true);
    try {
      const [dRes, aRes, vRes] = await Promise.allSettled([
        apiClient.listDoctors(),
        apiClient.listAppointments(),
        apiClient.listVisits(),
      ]);
      if (dRes.status === "fulfilled") {
        setDoctors(dRes.value);
        if (dRes.value[0] && !selectedDoctorId) {
          setSelectedDoctorId(dRes.value[0].id);
        }
      }
      if (aRes.status === "fulfilled") {
        setAppointments(aRes.value);
        const docId = selectedDoctorId || (dRes.status === "fulfilled" ? dRes.value[0]?.id : "");
        if (docId) {
          setSlotOffsetMin(computeNextFreeOffset(aRes.value, docId));
        }
      }
      if (vRes.status === "fulfilled") setVisits(vRes.value);
    } catch (err) {
      setError(err);
    } finally {
      setLoadingVisits(false);
    }
  }, [selectedDoctorId, computeNextFreeOffset]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace, context?.branch_code]);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSearching(true);
    try {
      const res = await apiClient.searchPatients(searchQuery);
      setPatients(res);
    } catch (err) {
      setError(err);
    } finally {
      setSearching(false);
    }
  }

  async function handleSelectPatient(p: PatientRecord) {
    setSelectedPatient(p);
    setDuplicates(p.possible_duplicates ?? []);
    setFhirJson(null);
    setDecryptedDetail(null);
    try {
      const detail = await apiClient.getPatient(p.id);
      setDecryptedDetail(detail);
    } catch {
      // May not have full PII access for some roles
    }
  }

  async function handleInspectFhir(id: string) {
    setError(null);
    try {
      const res = await apiClient.getPatientFhir(id);
      setFhirJson(JSON.stringify(res, null, 2));
    } catch (err) {
      setError(err);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setRegistering(true);
    try {
      const payload: {
        name: string;
        dob?: string;
        phone?: string;
        abha?: string;
        temporary?: boolean;
        gender?: string;
        dob_precision?: string;
      } = {
        name: name.trim(),
        gender,
        temporary: temporary || undefined,
      };
      if (dob) {
        payload.dob = dob;
        payload.dob_precision = dobPrecision;
      }
      if (phone.trim()) payload.phone = phone.trim();
      if (abha.trim()) payload.abha = abha.trim();

      const res = await apiClient.registerPatient(payload, regIdemKey);
      setSelectedPatient(res);
      setDecryptedDetail(res);
      setDuplicates(res.possible_duplicates ?? []);
      setNotice(
        `Registered ${res.name} (UHID: ${res.uhid}) • ABHA Verified: ${String(
          Boolean(res.abha_verified)
        )}`
      );
      setRegIdemKey(newIdempotencyKey());
      setName("");
      setPhone("");
      setAbha("");
    } catch (err) {
      setError(err);
    } finally {
      setRegistering(false);
    }
  }

  async function handleBookAppointment() {
    if (!selectedPatient || !selectedDoctorId) return;
    setError(null);
    try {
      const starts = new Date(Date.now() + slotOffsetMin * 60_000);
      const ends = new Date(starts.getTime() + 15 * 60_000);
      const appt = await apiClient.createAppointment({
        patientId: selectedPatient.id,
        doctorId: selectedDoctorId,
        startsAt: starts.toISOString(),
        endsAt: ends.toISOString(),
      });
      setNotice(`Appointment booked (${formatIstDateTime(appt.starts_at)}).`);
      await loadWorkspace();
    } catch (err) {
      setError(err);
    }
  }

  async function handleCheckIn(appointmentId?: string) {
    if (!selectedPatient && !appointmentId) return;
    setError(null);
    try {
      const targetPatient =
        appointmentId
          ? appointments.find((a) => a.id === appointmentId)?.patient_id || selectedPatient?.id
          : selectedPatient?.id;
      if (!targetPatient) return;

      const visit = await apiClient.checkInVisit({
        patient_id: targetPatient,
        assigned_doctor_id: selectedDoctorId || undefined,
        appointment_id: appointmentId,
      });
      setNotice(
        `Checked in! Token #${visit.token_no} (${visit.state}) on ${visit.service_date}.`
      );
      await loadWorkspace();
    } catch (err) {
      setError(err);
    }
  }

  async function handleTransition(visit: VisitSummary, targetState: VisitState) {
    if (
      targetState !== "WAITING_DOCTOR" &&
      targetState !== "IN_CONSULT" &&
      targetState !== "COMPLETED" &&
      targetState !== "NO_SHOW"
    ) {
      return;
    }
    setError(null);
    try {
      const updated = await apiClient.transitionVisit(visit.id, {
        expected_version: visit.version,
        target_state: targetState,
      });
      setNotice(`Token #${updated.token_no} transitioned to ${updated.state}.`);
      await loadWorkspace();
    } catch (err) {
      setError(err);
    }
  }

  async function handleReassign(visit: VisitSummary) {
    const doctorId = reassignDoctorId[visit.id] || selectedDoctorId;
    if (!doctorId) return;
    setError(null);
    try {
      const updated = await apiClient.reassignVisit(visit.id, {
        expected_version: visit.version,
        doctor_id: doctorId,
      });
      setNotice(`Token #${updated.token_no} reassigned to doctor.`);
      await loadWorkspace();
    } catch (err) {
      setError(err);
    }
  }

  const vq = visitSearch.trim().toLowerCase();
  const filteredVisits = visits.filter((v) => {
    if (stateFilter !== "ALL" && v.state !== stateFilter) return false;
    if (!vq) return true;
    return (
      String(v.token_no).includes(vq) ||
      (v.patient_name || "").toLowerCase().includes(vq) ||
      (v.uhid || "").toLowerCase().includes(vq)
    );
  });
  const visibleVisits = filteredVisits.slice(0, 80);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Reception, Registration, Duplicate Review & Visit Queue
          </h1>
          <p className="text-xs text-slate-600">
            Branch: <strong>{context?.branch ?? "—"}</strong> ({context?.branch_code ?? "—"}) •
            Blind-Index Search • Idempotent Check-In
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadWorkspace()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Sync Visits
        </button>
      </div>

      {!isOnline ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          Offline detected: canonical UHID & token allocation require server connectivity.
        </div>
      ) : null}

      {error ? <ErrorBanner error={error} onDismiss={() => setError(null)} /> : null}
      {notice ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-12">
        {/* Left: Search, Selected Patient, Register */}
        <div className="space-y-5 xl:col-span-5">
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Search className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Patient Search (`GET /patients?q=`)
            </h2>
            <form onSubmit={(e) => void handleSearch(e)} className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Name, UHID, or Phone..."
                aria-label="Search patients"
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
              <button
                type="submit"
                disabled={searching}
                className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
              >
                {searching ? "..." : "Search"}
              </button>
            </form>

            {patients.length > 0 ? (
              <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                {patients.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => void handleSelectPatient(p)}
                      className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-teal-50/50 ${
                        selectedPatient?.id === p.id ? "bg-teal-50" : ""
                      }`}
                    >
                      <div>
                        <p className="font-semibold text-slate-900">{p.name}</p>
                        <p className="font-mono text-[11px] text-slate-600">
                          {p.uhid} • {p.gender} • DOB: {p.dob || "—"}
                        </p>
                      </div>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                        Select
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          {selectedPatient ? (
            <section className="rounded-xl border border-teal-300 bg-teal-50/40 p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800">
                    Active Patient
                  </span>
                  <h3 className="text-sm font-bold text-slate-900">{selectedPatient.name}</h3>
                  <p className="font-mono text-xs text-slate-700">
                    {selectedPatient.uhid} • Phone:{" "}
                    {privacyMasked
                      ? maskPhoneNumber(decryptedDetail?.phone ?? selectedPatient.phone)
                      : decryptedDetail?.phone ?? selectedPatient.phone ?? "Protected"}{" "}
                    • ABHA:{" "}
                    {privacyMasked
                      ? maskAbhaNumber(decryptedDetail?.abha)
                      : decryptedDetail?.abha ?? "—"}{" "}
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-900">
                      abha_verified: {String(Boolean(decryptedDetail?.abha_verified))}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleInspectFhir(selectedPatient.id)}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <FileCode2 className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                  FHIR R4
                </button>
              </div>

              {fhirJson ? (
                <pre className="max-h-36 overflow-auto rounded border border-slate-200 bg-slate-950 p-2 font-mono text-[10px] text-emerald-300">
                  {fhirJson}
                </pre>
              ) : null}

              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Assigned Doctor (`GET /doctors`)
                  </label>
                  <select
                    aria-label="Assigned doctor"
                    value={selectedDoctorId}
                    onChange={(e) => setSelectedDoctorId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.display_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Slot Offset (minutes)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={slotOffsetMin}
                    onChange={(e) => setSlotOffsetMin(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCheckIn()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Walk-In Check-In (`POST /visits/check-in`)
                </button>
                <button
                  type="button"
                  onClick={() => void handleBookAppointment()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700 bg-white px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-50"
                >
                  <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Book Appointment
                </button>
              </div>
            </section>
          ) : null}

          {duplicates.length > 0 ? (
            <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-amber-900">
                Possible Duplicate Candidates Detected (`possible_duplicates[]`)
              </h3>
              <p className="text-[11px] text-amber-900">
                Automatic merging is blocked to protect shared family phone numbers. Review
                candidates below before continuing.
              </p>
              {duplicates.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between rounded border border-amber-200 bg-white px-3 py-1.5 text-xs"
                >
                  <span className="font-semibold">{d.name}</span>
                  <span className="font-mono text-[11px] text-slate-600">{d.uhid}</span>
                </div>
              ))}
            </section>
          ) : null}

          {/* Registration Form */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
              <UserPlus className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Register Patient (`POST /patients`)
            </h2>
            <form onSubmit={(e) => void handleRegister(e)} className="space-y-3 text-xs">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setRegIdemKey(newIdempotencyKey());
                }}
                placeholder="Patient Full Name *"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
              <div className="grid gap-2 sm:grid-cols-3">
                <select
                  aria-label="Gender"
                  value={gender}
                  onChange={(e) => setGender(e.target.value as Gender)}
                  className="rounded-lg border border-slate-300 px-2 py-1.5"
                >
                  <option value="female">female</option>
                  <option value="male">male</option>
                  <option value="other">other</option>
                  <option value="unknown">unknown</option>
                </select>
                <input
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  aria-label="Date of birth"
                  className="rounded-lg border border-slate-300 px-2 py-1.5"
                />
                <select
                  aria-label="DOB precision"
                  value={dobPrecision}
                  onChange={(e) => setDobPrecision(e.target.value as DobPrecision)}
                  className="rounded-lg border border-slate-300 px-2 py-1.5"
                >
                  <option value="EXACT">EXACT</option>
                  <option value="MONTH_YEAR">MONTH_YEAR</option>
                  <option value="ESTIMATED_YEAR">ESTIMATED_YEAR</option>
                </select>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Phone (10–15 digits, e.g. +919876543210)"
                  className="rounded-lg border border-slate-300 px-3 py-1.5"
                />
                <input
                  type="text"
                  value={abha}
                  onChange={(e) => setAbha(e.target.value)}
                  placeholder="14-digit ABHA (unverified capture)"
                  className="rounded-lg border border-slate-300 px-3 py-1.5"
                />
              </div>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={temporary}
                  onChange={(e) => setTemporary(e.target.checked)}
                />
                Emergency / Temporary UHID (`TMP`)
              </label>
              <button
                type="submit"
                disabled={registering}
                className="w-full rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {registering ? "Registering..." : "Register Patient"}
              </button>
            </form>
          </section>
        </div>

        {/* Right: Appointments + Active Visits Queue */}
        <div className="space-y-5 xl:col-span-7">
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Today&apos;s Branch Visits ({filteredVisits.length})
              </h2>
              <input
                type="search"
                value={visitSearch}
                onChange={(e) => setVisitSearch(e.target.value)}
                placeholder="Filter token, patient, UHID..."
                aria-label="Filter visits"
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
              />
              <div className="flex flex-wrap gap-1">
                {["ALL", "CHECKED_IN", "WAITING_DOCTOR", "IN_CONSULT", "COMPLETED", "NO_SHOW"].map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStateFilter(st)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                        stateFilter === st
                          ? "bg-teal-700 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      {st}
                    </button>
                  )
                )}
              </div>
            </div>

            {loadingVisits ? (
              <LoadingState label="Loading branch visits..." />
            ) : filteredVisits.length === 0 ? (
              <EmptyState
                title="No visits in this state"
                description="Register/select a patient on the left and click Walk-In Check-In to issue an atomic token."
              />
            ) : (
              <div className="space-y-2.5">
                {filteredVisits.length > visibleVisits.length ? (
                  <p className="rounded bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600">
                    Showing top {visibleVisits.length} of {filteredVisits.length} visits. Use filter above to narrow.
                  </p>
                ) : null}
                {visibleVisits.map((v) => (
                  <div
                    key={v.id}
                    className="rounded-xl border border-slate-200 bg-white p-3 text-xs space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <span className="rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-sm font-bold text-white">
                          #{v.token_no}
                        </span>
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            {v.patient_name || "Patient"}{" "}
                            <span className="font-mono text-xs text-slate-500">
                              ({v.uhid || "—"})
                            </span>
                          </p>
                          <p className="font-mono text-[11px] text-slate-600">
                            State: {v.state} • Doctor: {v.doctor_name || "Unassigned"} • v
                            {v.version}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {v.state === "CHECKED_IN" ? (
                          <button
                            type="button"
                            onClick={() => void handleTransition(v, "WAITING_DOCTOR")}
                            className="rounded bg-teal-700 px-2.5 py-1 font-semibold text-white hover:bg-teal-800"
                          >
                            Move to Waiting
                          </button>
                        ) : null}
                        {v.state === "WAITING_DOCTOR" ? (
                          <button
                            type="button"
                            onClick={() => void handleTransition(v, "IN_CONSULT")}
                            className="rounded bg-sky-700 px-2.5 py-1 font-semibold text-white hover:bg-sky-800"
                          >
                            Call In Consult
                          </button>
                        ) : null}
                        {v.state !== "COMPLETED" && v.state !== "NO_SHOW" ? (
                          <button
                            type="button"
                            onClick={() => void handleTransition(v, "NO_SHOW")}
                            className="rounded border border-rose-300 px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            Mark No-Show
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setSlipVisit(v)}
                          className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Token Slip
                        </button>
                      </div>
                    </div>

                    {v.state !== "COMPLETED" && v.state !== "NO_SHOW" && doctors.length > 0 ? (
                      <div className="flex items-center gap-2 border-t border-slate-100 pt-2">
                        <select
                          aria-label={`Reassign doctor for token ${v.token_no}`}
                          value={reassignDoctorId[v.id] || v.doctor_id || selectedDoctorId}
                          onChange={(e) =>
                            setReassignDoctorId((prev) => ({
                              ...prev,
                              [v.id]: e.target.value,
                            }))
                          }
                          className="rounded border border-slate-300 px-2 py-1 text-xs"
                        >
                          {doctors.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.display_name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void handleReassign(v)}
                          className="rounded border border-slate-300 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Reassign Doctor
                        </button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Scheduled Appointments (`GET /appointments`)
            </h2>
            {appointments.length === 0 ? (
              <p className="text-xs text-slate-500">No booked appointments yet.</p>
            ) : (
              <div className="space-y-2">
                {appointments.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {a.patient_name || a.patient_id.slice(0, 8)} →{" "}
                        {a.doctor_name || a.doctor_id.slice(0, 8)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {formatIstDateTime(a.starts_at)} • Status: {a.status}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <a
                        href={buildWhatsAppDeepLink(
                          undefined,
                          `Namaste ${a.patient_name || ""}, reminder for your appointment with ${a.doctor_name || "Doctor"} at ${formatIstDateTime(a.starts_at)}.`
                        )}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded border border-emerald-400 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100"
                      >
                        WhatsApp
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleCheckIn(a.id)}
                        className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800"
                      >
                        Check-In Appt
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      <PrintPreviewModal
        open={Boolean(slipVisit)}
        title="OPD Queue Token Slip"
        onClose={() => setSlipVisit(null)}
      >
        {slipVisit ? (
          <div className="mx-auto max-w-sm space-y-3 border border-dashed border-slate-400 p-5 text-center text-xs">
            <p className="font-bold uppercase tracking-wider text-teal-800">
              {context?.clinic || "SwasthyaOS Clinic"} — {context?.branch || "OPD"}
            </p>
            <div className="rounded-xl bg-slate-900 py-3 text-white">
              <p className="text-[10px] uppercase tracking-widest text-slate-300">OPD TOKEN</p>
              <p className="font-mono text-4xl font-extrabold">#{slipVisit.token_no}</p>
            </div>
            <div className="space-y-1 text-left font-mono text-[11px]">
              <p>Patient: {slipVisit.patient_name || "Patient"}</p>
              <p>UHID: {slipVisit.uhid || "—"}</p>
              <p>Doctor: {slipVisit.doctor_name || "Assigned Counter"}</p>
              <p>Date (IST): {slipVisit.service_date}</p>
            </div>
            <svg
              viewBox="0 0 180 32"
              className="mx-auto h-8 w-44"
              aria-label="Token pass barcode"
            >
              {Array.from(slipVisit.id.replace(/-/g, "").slice(0, 24)).map((ch, idx) => {
                const w = (parseInt(ch, 16) % 3) + 1;
                return (
                  <rect
                    key={idx}
                    x={4 + idx * 7}
                    y={2}
                    width={w}
                    height={28}
                    fill="#0f172a"
                  />
                );
              })}
            </svg>
            <p className="font-mono text-[10px] text-slate-500">
              REF: {slipVisit.id.slice(0, 8).toUpperCase()}
            </p>
          </div>
        ) : null}
      </PrintPreviewModal>
    </div>
  );
}
