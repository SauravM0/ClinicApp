"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BarChart3, Building2, RefreshCw, Shield, Users } from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { formatPaiseToINR } from "@/lib/formatters";
import { LoadingState } from "@/components/FeedbackStates";
import type {
  Appointment,
  BillingServiceItem,
  DoctorOption,
  InvoiceRecord,
  IpdAdmission,
  VisitSummary,
} from "@/lib/types";

const RBAC_ROLES = [
  { role: "admin", scope: "Tenant / Branch", capabilities: "Full branch management, audit logs, billing, clinical & IPD oversight" },
  { role: "reception", scope: "Active branch", capabilities: "Patient registration, appointments, check-in, visit reassign, consents" },
  { role: "doctor", scope: "Active branch", capabilities: "OPD SOAP draft, e-Rx sign (reg_no required), addenda, lab verify, IPD discharge" },
  { role: "nurse", scope: "Active branch", capabilities: "Vitals observations, IPD MAR administration, lab sample & critical ack" },
  { role: "pharmacist", scope: "Active branch", capabilities: "FEFO dispensing, Schedule H1 register, return inspection & quarantine" },
  { role: "lab_tech", scope: "Active branch", capabilities: "Sample collection, processing & encrypted lab result drafts" },
  { role: "billing", scope: "Active branch", capabilities: "GST invoices, finalize, cash/UPI orders, Tally XML, IPD bills, TPA claims" },
];

export default function AdminAnalyticsPage() {
  const { context, healthStatus, refreshHealth } = useAuth();
  const [visits, setVisits] = useState<VisitSummary[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [admissions, setAdmissions] = useState<IpdAdmission[]>([]);
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [services, setServices] = useState<BillingServiceItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    const [vRes, aRes, iRes, admRes, dRes, sRes] = await Promise.allSettled([
      apiClient.listVisits(),
      apiClient.listAppointments(),
      apiClient.listInvoices(),
      apiClient.listIpdAdmissions(),
      apiClient.listDoctors(),
      apiClient.listBillingServices(),
    ]);
    if (vRes.status === "fulfilled") setVisits(vRes.value);
    if (aRes.status === "fulfilled") setAppointments(aRes.value);
    if (iRes.status === "fulfilled") setInvoices(iRes.value);
    if (admRes.status === "fulfilled") setAdmissions(admRes.value);
    if (dRes.status === "fulfilled") setDoctors(dRes.value);
    if (sRes.status === "fulfilled") setServices(sRes.value);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, context?.branch_code]);

  const byVisitState = visits.reduce<Record<string, number>>((acc, v) => {
    acc[v.state] = (acc[v.state] ?? 0) + 1;
    return acc;
  }, {});

  const collectedPaise = invoices.reduce((s, inv) => s + (inv.paid_paise || 0), 0);
  const billedPaise = invoices.reduce((s, inv) => s + (inv.total_paise || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Admin Analytics, Branch Context & Role Directory
          </h1>
          <p className="text-xs text-slate-600">
            Clinic: <strong>{context?.clinic ?? "—"}</strong> • Branch:{" "}
            <strong>
              {context?.branch ?? "—"} ({context?.branch_code ?? "—"})
            </strong>
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void refreshHealth();
            void loadAnalytics();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh Analytics
        </button>
      </div>

      {loading ? <LoadingState label="Computing live branch analytics..." /> : null}

      {invoices.length >= 100 || appointments.length >= 100 ? (
        <div
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-950"
        >
          Truncated dataset warning: backend list endpoints return at most 100 rows (
          {invoices.length} invoices, {appointments.length} appointments fetched). Collections and
          appointment totals below reflect only the latest 100 records until server-side summary
          pagination/aggregation is added.
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Today Visits (IST)</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{visits.length}</p>
          <p className="mt-1 text-[11px] text-slate-500">Appointments: {appointments.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Collections / Billed</p>
          <p className="mt-1 font-mono text-lg font-bold text-teal-700">
            {formatPaiseToINR(collectedPaise)}
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            of {formatPaiseToINR(billedPaise)} billed
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">IPD Admissions</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{admissions.length}</p>
          <p className="mt-1 text-[11px] text-slate-500">Active branch stays</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Branch Doctors</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{doctors.length}</p>
          <p className="mt-1 text-[11px] text-slate-500">
            API Health: {healthStatus.ok ? "ok" : "down"}
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-teal-700" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              OPD Queue State Distribution (`GET /visits`)
            </h2>
          </div>
          {visits.length === 0 ? (
            <p className="text-xs text-slate-500">No OPD visits recorded today.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {Object.entries(byVisitState).map(([state, count]) => (
                <div key={state} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="font-mono text-[10px] text-slate-500">{state}</p>
                  <p className="mt-1 text-lg font-bold text-slate-900">{count}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-teal-700" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              Branch Doctors & Tariff Catalog
            </h2>
          </div>
          <div className="space-y-1.5 text-xs">
            {doctors.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between rounded border border-slate-100 bg-slate-50 px-3 py-1.5"
              >
                <span className="font-semibold text-slate-900">{d.display_name}</span>
                <span className="font-mono text-[11px] text-slate-600">
                  Reg: {d.reg_no || "Unregistered"}
                </span>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-500">
            Active Tax-Configured Service Codes: <strong>{services.length}</strong> (`GET
            /billing/services`)
          </p>
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900">
            Staff RBAC Matrix (`docs/API_CONTRACT.md`)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 font-semibold">Role</th>
                <th className="px-3 py-2 font-semibold">Scope</th>
                <th className="px-3 py-2 font-semibold">Authoritative Permissions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {RBAC_ROLES.map((r) => (
                <tr key={r.role}>
                  <td className="px-3 py-2 font-mono font-semibold text-slate-900">{r.role}</td>
                  <td className="px-3 py-2 text-slate-600">{r.scope}</td>
                  <td className="px-3 py-2 text-slate-700">{r.capabilities}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
          <Shield className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
          Tenant & branch isolation is enforced via PostgreSQL FORCE RLS using session context.
        </p>
      </section>
    </div>
  );
}
