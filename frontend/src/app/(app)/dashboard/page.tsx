"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BedDouble,
  ClipboardList,
  CreditCard,
  FlaskConical,
  Pill,
  RefreshCw,
  Stethoscope,
} from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { formatPaiseToINR } from "@/lib/formatters";
import { LoadingState } from "@/components/FeedbackStates";
import type { BedRecord, InvoiceRecord, VisitSummary } from "@/lib/types";

export default function DashboardPage() {
  const { context, email } = useAuth();
  const [visits, setVisits] = useState<VisitSummary[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [beds, setBeds] = useState<BedRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    const [vRes, iRes, bRes] = await Promise.allSettled([
      apiClient.listVisits(),
      apiClient.listInvoices(),
      apiClient.listIpdBeds(),
    ]);
    if (vRes.status === "fulfilled") setVisits(vRes.value);
    if (iRes.status === "fulfilled") setInvoices(iRes.value);
    if (bRes.status === "fulfilled") setBeds(bRes.value);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, context?.branch_code]);

  const waiting = visits.filter((v) =>
    ["BOOKED", "CHECKED_IN", "WAITING_DOCTOR"].includes(v.state)
  ).length;
  const inConsult = visits.filter((v) => v.state === "IN_CONSULT").length;
  const completed = visits.filter((v) => v.state === "COMPLETED").length;
  const totalBilledPaise = invoices.reduce((acc, inv) => acc + (inv.total_paise || 0), 0);
  const occupiedBeds = beds.filter((b) => b.status === "OCCUPIED").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Clinic Command Center</h1>
          <p className="text-xs text-slate-600">
            Clinic: <strong>{context?.clinic ?? "—"}</strong> • Branch:{" "}
            <strong>
              {context?.branch ?? "—"} ({context?.branch_code ?? "—"})
            </strong>{" "}
            • Role: <code className="font-mono">{context?.role ?? "—"}</code> ({email ?? "—"})
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSummary()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh Snapshot
        </button>
      </div>

      {loading ? (
        <LoadingState label="Loading branch operational snapshot..." />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">OPD Waiting / Checked-In</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{waiting}</p>
              <p className="mt-1 text-[11px] text-slate-500">
                Active consults: {inConsult} • Completed: {completed}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Branch Invoices</p>
              <p className="mt-1 text-2xl font-bold text-teal-700">{invoices.length}</p>
              <p className="mt-1 font-mono text-[11px] text-slate-500">
                Total: {formatPaiseToINR(totalBilledPaise)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">IPD Beds Occupied</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">
                {occupiedBeds} / {beds.length}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Active branch bed capacity</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Active Role Context</p>
              <p className="mt-1 font-mono text-xl font-bold text-emerald-700">
                {context?.role ?? "—"}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Server-validated via GET /context</p>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[
              {
                href: "/reception",
                title: "Reception & Visits",
                desc: "Walk-in / ABHA capture, duplicate review, appointments, check-in & reassign.",
                icon: ClipboardList,
              },
              {
                href: "/opd",
                title: "Doctor OPD Console",
                desc: "Vitals, SOAP draft, SHA-256 e-Rx sign, addenda & PDF download.",
                icon: Stethoscope,
              },
              {
                href: "/ipd",
                title: "IPD Wards, MAR & TPA",
                desc: "Bed/ward map, atomic transfers, 5-rights MAR, discharge, billing & claims.",
                icon: BedDouble,
              },
              {
                href: "/pharmacy",
                title: "Pharmacy & FEFO",
                desc: "FEFO dispensing, Schedule H1 register & partial return inspection.",
                icon: Pill,
              },
              {
                href: "/lab",
                title: "Lab & Diagnostics",
                desc: "Orders, sample barcodes, result verify & critical read-back alerts.",
                icon: FlaskConical,
              },
              {
                href: "/billing",
                title: "Billing, GST & Tally",
                desc: "Paise GST invoices, cash & UPI sandbox orders, Tally XML export.",
                icon: CreditCard,
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <Link
                  key={card.href}
                  href={card.href}
                  className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 transition hover:border-teal-400 hover:shadow-sm"
                >
                  <div>
                    <Icon className="h-5 w-5 text-teal-700" aria-hidden="true" />
                    <h2 className="mt-3 text-sm font-semibold text-slate-900">{card.title}</h2>
                    <p className="mt-1 text-xs text-slate-600">{card.desc}</p>
                  </div>
                  <div className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-teal-700 group-hover:underline">
                    Open Workspace <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                </Link>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
