'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { BranchModuleKey } from '../../../packages/contracts/enterprise-modules';
import { apiRequest } from './api';
import { landingRouteForRole } from './role-routes';
import type { BranchModule, Context } from './types';
import { trackUmamiEvent } from './UmamiTracker';

const SESSION_KEY = 'clinic_session_token';

interface AuthContextValue {
  token: string;
  context: Context | null;
  branchModules: BranchModule[];
  ready: boolean;
  busy: boolean;
  error: string;
  setError: (msg: string) => void;
  login: (email: string, password: string, branchCode: string) => Promise<Context>;
  logout: () => Promise<void>;
  refreshModules: () => Promise<BranchModule[]>;
  moduleEnabled: (key: BranchModuleKey) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage.getItem(SESSION_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeStoredToken(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) window.sessionStorage.setItem(SESSION_KEY, token);
    else window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore storage failures */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState('');
  const [context, setContext] = useState<Context | null>(null);
  const [branchModules, setBranchModules] = useState<BranchModule[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadSession = useCallback(async (sessionToken: string): Promise<Context> => {
    const [ctx, mods] = await Promise.all([
      apiRequest<Context>('/context', sessionToken),
      apiRequest<BranchModule[]>('/modules', sessionToken).catch(() => [] as BranchModule[]),
    ]);
    setContext(ctx);
    setBranchModules(Array.isArray(mods) ? mods : []);
    setToken(sessionToken);
    return ctx;
  }, []);

  useEffect(() => {
    const stored = readStoredToken();
    if (!stored) {
      setReady(true);
      return;
    }
    loadSession(stored)
      .catch(() => {
        writeStoredToken('');
        setToken('');
        setContext(null);
        setBranchModules([]);
      })
      .finally(() => setReady(true));
  }, [loadSession]);

  const login = useCallback(
    async (email: string, password: string, branchCode: string): Promise<Context> => {
      setBusy(true);
      setError('');
      try {
        const res = await apiRequest<{ token: string }>('/auth/login', '', {
          body: { email, password, branchCode },
        });
        const ctx = await loadSession(res.token);
        writeStoredToken(res.token);
        trackUmamiEvent('portal_login', { portal: landingRouteForRole(ctx.role) });
        return ctx;
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Sign-in failed';
        setError(message);
        throw e;
      } finally {
        setBusy(false);
      }
    },
    [loadSession],
  );

  const logout = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      if (token) {
        await apiRequest('/auth/logout', token, { body: {} }).catch(() => undefined);
      }
    } finally {
      writeStoredToken('');
      setToken('');
      setContext(null);
      setBranchModules([]);
      setBusy(false);
    }
  }, [token]);

  const refreshModules = useCallback(async (): Promise<BranchModule[]> => {
    if (!token) return [];
    const mods = await apiRequest<BranchModule[]>('/modules', token);
    const list = Array.isArray(mods) ? mods : [];
    setBranchModules(list);
    return list;
  }, [token]);

  const moduleEnabled = useCallback(
    (key: BranchModuleKey) => branchModules.find(m => m.module_key === key)?.enabled ?? true,
    [branchModules],
  );

  return (
    <AuthContext.Provider
      value={{
        token,
        context,
        branchModules,
        ready,
        busy,
        error,
        setError,
        login,
        logout,
        refreshModules,
        moduleEnabled,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useClinicAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useClinicAuth must be used inside AuthProvider');
  return ctx;
}
