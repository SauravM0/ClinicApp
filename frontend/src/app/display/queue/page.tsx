"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Monitor, RefreshCw, ShieldCheck, Wifi, WifiOff } from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { deriveWsQueueUrl } from "@/lib/config";
import { useAuth } from "@/lib/auth-context";
import type { BoardToken } from "@/lib/types";

interface WsQueueMessage {
  type: "snapshot" | "queue.token.updated" | "queue.token.removed" | "heartbeat" | "error";
  tokens?: BoardToken[];
  token?: BoardToken;
  token_number?: string;
  at?: string;
  code?: string;
  message?: string;
}

export default function LobbyTokenBoardPage() {
  const { isAuthenticated, context } = useAuth();
  const [tokens, setTokens] = useState<BoardToken[]>([]);
  const [status, setStatus] = useState<"DISCONNECTED" | "CONNECTING" | "LIVE" | "ERROR">(
    "DISCONNECTED"
  );
  const [lastHeartbeat, setLastHeartbeat] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const connectBoard = useCallback(async () => {
    if (!isAuthenticated) return;
    setStatus("CONNECTING");
    setErrorMsg(null);

    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }

    try {
      const ticketRes = await apiClient.createQueueStreamTicket();
      const ws = new WebSocket(deriveWsQueueUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "auth", ticket: ticketRes.ticket }));
        setStatus("LIVE");
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as WsQueueMessage;
          if (msg.type === "snapshot" && Array.isArray(msg.tokens)) {
            setTokens(msg.tokens);
          } else if (msg.type === "queue.token.updated" && msg.token) {
            const updated = msg.token;
            setTokens((prev) => {
              const idx = prev.findIndex((t) => t.token_number === updated.token_number);
              if (idx === -1) return [...prev, updated];
              const copy = [...prev];
              copy[idx] = updated;
              return copy;
            });
          } else if (msg.type === "queue.token.removed" && msg.token_number) {
            setTokens((prev) =>
              prev.filter((t) => t.token_number !== msg.token_number)
            );
          } else if (msg.type === "heartbeat" && msg.at) {
            setLastHeartbeat(msg.at);
          } else if (msg.type === "error") {
            setErrorMsg(msg.message || msg.code || "Stream error");
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onerror = () => {
        setStatus("ERROR");
        setErrorMsg("WebSocket connection error on /api/v1/ws/queue.");
      };

      ws.onclose = () => {
        setStatus((prev) => (prev === "LIVE" ? "DISCONNECTED" : prev));
      };

      // Tickets expire in 60s; re-mint at 50s for continuous kiosk display
      refreshTimerRef.current = setTimeout(() => {
        void connectBoard();
      }, 50_000);
    } catch (err) {
      setStatus("ERROR");
      setErrorMsg(
        err instanceof Error ? err.message : "Unable to acquire queue stream ticket."
      );
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void connectBoard();
    return () => {
      if (wsRef.current) wsRef.current.close();
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [connectBoard]);

  const activeNow = tokens.filter((t) =>
    ["IN_CONSULT", "ACTIVE"].includes(t.coarse_state) || t.station === "IN_CONSULT"
  );
  const waiting = tokens.filter((t) => !activeNow.includes(t));

  return (
    <div className="min-h-screen bg-slate-950 p-6 text-slate-50">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <Monitor className="h-7 w-7 text-teal-400" aria-hidden="true" />
            <div>
              <h1 className="text-2xl font-bold tracking-tight">
                Waiting Room Token Display — {context?.branch ?? "Clinic Lobby"}
              </h1>
              <p className="flex items-center gap-1.5 text-xs text-slate-400">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                Zero-PHI Allowlisted Feed (Token #, Station & Coarse State Only)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                status === "LIVE"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-amber-500/20 text-amber-300"
              }`}
            >
              {status === "LIVE" ? (
                <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {status}
              {lastHeartbeat ? ` (${lastHeartbeat.slice(11, 19)}Z)` : ""}
            </span>
            <button
              type="button"
              onClick={() => void connectBoard()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Reconnect Ticket
            </button>
          </div>
        </header>

        {!isAuthenticated ? (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-950/30 p-6 text-sm text-amber-200">
            Staff kiosk authentication is required to mint a single-use{" "}
            <code className="font-mono">POST /queue/stream-ticket</code> WebSocket ticket.{" "}
            <Link href="/login" className="font-semibold underline">
              Sign in as kiosk/reception
            </Link>
            .
          </div>
        ) : null}

        {errorMsg ? (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-4 text-xs text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-12">
          <section className="rounded-2xl border border-teal-500/30 bg-slate-900 p-6 lg:col-span-5">
            <h2 className="mb-4 text-sm font-bold uppercase tracking-widest text-teal-400">
              Now Serving
            </h2>
            {activeNow.length === 0 ? (
              <p className="text-sm text-slate-400">No active consultations right now.</p>
            ) : (
              <div className="space-y-3">
                {activeNow.map((t) => (
                  <div
                    key={t.token_number}
                    className="flex items-center justify-between rounded-xl border border-teal-500/40 bg-teal-950/40 px-5 py-4"
                  >
                    <span className="font-mono text-4xl font-extrabold text-white">
                      #{t.token_number}
                    </span>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-teal-300">{t.station}</p>
                      <p className="text-xs text-slate-400">{t.coarse_state}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6 lg:col-span-7">
            <h2 className="mb-4 text-sm font-bold uppercase tracking-widest text-slate-400">
              Waiting Queue
            </h2>
            {waiting.length === 0 ? (
              <p className="text-sm text-slate-400">Waiting queue is empty.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {waiting.map((t) => (
                  <div
                    key={t.token_number}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3"
                  >
                    <span className="font-mono text-2xl font-bold text-slate-100">
                      #{t.token_number}
                    </span>
                    <div className="text-right">
                      <p className="text-xs font-semibold text-slate-300">{t.station}</p>
                      <p className="text-[11px] text-slate-500">{t.coarse_state}</p>
                    </div>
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
