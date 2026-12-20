import type { AuthMeResponse } from '@gympulse/shared';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiRequest, setCsrfToken } from '../lib/api';

interface AuthContextValue {
  auth: AuthMeResponse | null;
  loading: boolean;
  selectedBranchId: string;
  setSelectedBranchId: (id: string) => void;
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  registerGym: (payload: Record<string, unknown>) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthMeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedBranchId, setSelectedBranchId] = useState('ALL');

  const applySession = useCallback((session: AuthMeResponse | null) => {
    setAuth(session);
    setCsrfToken(session?.csrfToken ?? null);
    if (session && !session.allBranches && session.allowedBranchIds.length === 1) {
      setSelectedBranchId(session.allowedBranchIds[0]!);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await apiRequest<{ data: AuthMeResponse }>('/auth/me');
      applySession(res.data);
    } catch {
      applySession(null);
    } finally {
      setLoading(false);
    }
  }, [applySession]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await apiRequest<{ data: AuthMeResponse }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      applySession(res.data);
    },
    [applySession],
  );

  const registerGym = useCallback(
    async (payload: Record<string, unknown>) => {
      const res = await apiRequest<{ data: AuthMeResponse }>('/auth/register-gym', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      applySession(res.data);
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    await apiRequest('/auth/logout', { method: 'POST' }).catch(() => undefined);
    applySession(null);
  }, [applySession]);

  return (
    <AuthContext.Provider
      value={{
        auth,
        loading,
        selectedBranchId,
        setSelectedBranchId,
        refresh,
        login,
        registerGym,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
