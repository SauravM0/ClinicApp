"use client";

import React from "react";
import type { CapabilityStatus } from "@/lib/types";

const STYLES: Record<
  CapabilityStatus,
  { label: string; classes: string; description: string }
> = {
  LOCAL_CAPTURE: {
    label: "LOCAL_CAPTURE",
    classes: "border-amber-300 bg-amber-50 text-amber-900",
    description: "Identifier stored locally encrypted; NOT verified or ABDM-certified.",
  },
  SANDBOX_VALIDATED: {
    label: "SANDBOX_VALIDATED",
    classes: "border-sky-300 bg-sky-50 text-sky-900",
    description: "Passed partner/NHA sandbox tests; production certification pending.",
  },
  PRODUCTION_CERTIFIED: {
    label: "PRODUCTION_CERTIFIED",
    classes: "border-emerald-300 bg-emerald-50 text-emerald-900",
    description: "Live NHA/payer onboarding & profile certification evidence active.",
  },
};

export function CapabilityBadge({
  status,
  showDescription = false,
}: {
  status: CapabilityStatus;
  showDescription?: boolean;
}) {
  const cfg = STYLES[status] ?? STYLES.LOCAL_CAPTURE;
  return (
    <div className="inline-flex flex-col gap-0.5">
      <span
        className={`inline-flex w-fit items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${cfg.classes}`}
      >
        {cfg.label}
      </span>
      {showDescription ? (
        <span className="text-[11px] text-slate-600">{cfg.description}</span>
      ) : null}
    </div>
  );
}
