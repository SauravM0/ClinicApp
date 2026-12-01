"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { apiClient, registerAuthHooks } from "./api-client";
import type { HealthResponse, StaffContextResponse, StaffRole } from "./types";

interface StoredSession {
  token: string;
  email: string;
  expiresAt: number;
  context: StaffContextResponse | null;
}

const SESSION_KEY = "clinic_os_staff_session_v2";

interface AuthContextValue {
  isReady: boolean;
  isAuthenticated: boolean;
  isOnline: boolean;
  healthStatus: { ok: boolean; data: HealthResponse | null };
  email: string | null;
  context: StaffContextResponse | null;
  token: string | null;
  login: (payload: { email: string; password: string; branchCode: string }) => Promise<void>;
  logout: () => Promise<void>;
  refreshContext: () => Promise<void>;
  refreshHealth: () => Promise<void>;
  hasRole: (allowed: StaffRole[]) => boolean;
  privacyMasked: boolean;
  setPrivacyMasked: React.Dispatch<React.SetStateAction<boolean>>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isReady, setIsReady] = useState(false);
  const [session, setSession] = useState<StoredSession | null>(null);
  const sessionRef = useRef<StoredSession | null>(null);
  sessionRef.current = session;
  const [privacyMasked, setPrivacyMasked] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [healthStatus, setHealthStatus] = useState<{
    ok: boolean;
    data: HealthResponse | null;
  }>({ ok: false, data: null });

  const persistSession = useCallback((next: StoredSession | null) => {
    sessionRef.current = next;
    setSession(next);
    if (typeof window !== "undefined") {
      if (next) {
        window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(next));
      } else {
        window.sessionStorage.removeItem(SESSION_KEY);
      }
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const data = await apiClient.health();
      setHealthStatus({ ok: data.status === "ok", data });
    } catch {
      setHealthStatus({ ok: false, data: null });
    }
  }, []);

  const refreshContext = useCallback(async () => {
    try {
      const ctx = await apiClient.context();
      setSession((prev) => {
        if (!prev) return prev;
        const next: StoredSession = { ...prev, context: ctx };
        if (typeof window !== "undefined") {
          window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(next));
        }
        return next;
      });
    } catch {
      // Unauthorized handled by hook
    }
  }, []);

  useEffect(() => {
    registerAuthHooks({
      getStaffToken: () => sessionRef.current?.token ?? null,
      onUnauthorized: () => {
        persistSession(null);
      },
    });
  }, [persistSession]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOnline(window.navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as StoredSession;
        if (parsed?.token && parsed.expiresAt > Date.now()) {
          sessionRef.current = parsed;
          setSession(parsed);
        } else {
          window.sessionStorage.removeItem(SESSION_KEY);
        }
      } catch {
        window.sessionStorage.removeItem(SESSION_KEY);
      }
    }
    registerAuthHooks({
      getStaffToken: () => sessionRef.current?.token ?? null,
      onUnauthorized: () => {
        persistSession(null);
      },
    });
    setIsReady(true);
    void refreshHealth();

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [refreshHealth, persistSession]);

  useEffect(() => {
    if (session?.token && !session.context) {
      void refreshContext();
    }
  }, [session?.token, session?.context, refreshContext]);

  const login = useCallback(
    async (payload: { email: string; password: string; branchCode: string }) => {
      const loginRes = await apiClient.login(payload);
      const tempSession: StoredSession = {
        token: loginRes.token,
        email: payload.email.trim().toLowerCase(),
        expiresAt: Date.now() + loginRes.expiresIn * 1000,
        context: null,
      };
      persistSession(tempSession);
      registerAuthHooks({
        getStaffToken: () => tempSession.token,
        onUnauthorized: () => persistSession(null),
      });
      const ctx = await apiClient.context();
      persistSession({ ...tempSession, context: ctx });
    },
    [persistSession]
  );

  const logout = useCallback(async () => {
    try {
      if (session?.token) {
        await apiClient.logout();
      }
    } catch {
      // Clear local session regardless
    } finally {
      persistSession(null);
    }
  }, [session?.token, persistSession]);

  const hasRole = useCallback(
    (allowed: StaffRole[]) => {
      const role = session?.context?.role;
      if (!role) return false;
      if (role === "admin") return true;
      return allowed.includes(role);
    },
    [session?.context?.role]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      isReady,
      isAuthenticated: Boolean(session?.token),
      isOnline,
      healthStatus,
      email: session?.email ?? null,
      context: session?.context ?? null,
      token: session?.token ?? null,
      login,
      logout,
      refreshContext,
      refreshHealth,
      hasRole,
      privacyMasked,
      setPrivacyMasked,
    }),
    [
      isReady,
      session,
      isOnline,
      healthStatus,
      login,
      logout,
      refreshContext,
      refreshHealth,
      hasRole,
      privacyMasked,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
