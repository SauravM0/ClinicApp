"use client";

import React from "react";
import { AlertTriangle, Lock, RefreshCw, ShieldAlert, Inbox } from "lucide-react";
import { ApiClientError } from "@/lib/api-client";

export function LoadingState({ label = "Loading clinical records..." }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white p-8 text-slate-600"
    >
      <RefreshCw className="h-6 w-6 animate-spin text-teal-700" aria-hidden="true" />
      <p className="text-sm font-medium">{label}</p>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center">
      <Inbox className="h-8 w-8 text-slate-400" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="max-w-md text-xs text-slate-600">{description}</p>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorBanner({
  error,
  onRetry,
  onDismiss,
}: {
  error: unknown;
  onRetry?: () => void;
  onDismiss?: () => void;
}) {
  if (!error) return null;
  const apiErr = error instanceof ApiClientError ? error : null;
  const message =
    apiErr?.message || (error instanceof Error ? error.message : String(error));

  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-rose-950 shadow-xs"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">
              {apiErr ? `API Error (${apiErr.status})` : "Operation Error"}
            </span>
            {apiErr?.requestId ? (
              <span className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-[11px] text-rose-800">
                req:{apiErr.requestId.slice(0, 8)}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-rose-900">{message}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onRetry && (apiErr?.retryable ?? true) ? (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-100"
            >
              Retry
            </button>
          ) : null}
          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-lg px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100"
            >
              Dismiss
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function FeatureDisabledNotice({
  moduleName,
  featureFlag,
}: {
  moduleName: string;
  featureFlag: string;
}) {
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-6 text-amber-950">
      <div className="flex items-start gap-3">
        <Lock className="mt-0.5 h-6 w-6 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="space-y-1.5">
          <h2 className="text-base font-semibold">
            {moduleName} is feature-gated (404 FEATURE_DISABLED)
          </h2>
          <p className="text-sm text-amber-900">
            This module is controlled by server feature flag{" "}
            <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-xs">
              {featureFlag}
            </code>
            . Enable it on the backend tenant profile to unlock this workbench.
          </p>
        </div>
      </div>
    </div>
  );
}

export function ConflictModal({
  open,
  title = "Version / State Conflict (409)",
  description,
  onReloadLatest,
  onClose,
}: {
  open: boolean;
  title?: string;
  description: string;
  onReloadLatest: () => void;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start gap-3">
          <ShieldAlert className="h-6 w-6 shrink-0 text-amber-600" aria-hidden="true" />
          <div className="space-y-2">
            <h3 id="conflict-modal-title" className="text-base font-semibold text-slate-900">
              {title}
            </h3>
            <p className="text-sm text-slate-600">{description}</p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Keep Editing Draft
          </button>
          <button
            type="button"
            onClick={onReloadLatest}
            className="rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800"
          >
            Reload Server Version
          </button>
        </div>
      </div>
    </div>
  );
}
