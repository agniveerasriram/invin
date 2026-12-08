import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { hasAnyPermission, hasPermission, type Permission, type Role } from '@shared/rbac';
import type { AuthUser } from '@shared/types';
import { apiRequest } from '../lib/api';

export type OnboardingStatus = 'PENDING' | 'COMPLETED' | 'SKIPPED';

export interface RegisterCompanyPayload {
  companyName: string;
  adminName: string;
  email: string;
  password: string;
  currency?: string;
  warehouseName?: string;
  inventoryMode?: 'existing' | 'fresh';
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  companyName: string;
  onboardingStatus: OnboardingStatus;
  login: (email: string, password: string) => Promise<AuthUser>;
  ssoLogin: (provider: 'google' | 'okta' | 'azure_ad', email: string) => Promise<AuthUser>;
  registerCompany: (payload: RegisterCompanyPayload) => Promise<AuthUser>;
  runCompanySetup: (payload: {
    action: 'CREATE_OR_RENAME' | 'SKIP' | 'ACCESS_EXISTING';
    companyName?: string;
    currency?: string;
    warehouseName?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  can: (permission: Permission) => boolean;
  canAny: (permissions: Permission[]) => boolean;
  announce: (message: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [companyName, setCompanyName] = useState('Invin Enterprise Logistics');
  const [onboardingStatus, setOnboardingStatus] = useState<OnboardingStatus>('PENDING');
  const [liveMessage, setLiveMessage] = useState('');

  const refreshSession = useCallback(async () => {
    try {
      const data = await apiRequest<{
        user: AuthUser;
        companyName?: string;
        onboardingStatus?: OnboardingStatus;
      }>('/api/auth/me');
      setUser(data.user);
      if (data.companyName) setCompanyName(data.companyName);
      if (data.onboardingStatus) setOnboardingStatus(data.onboardingStatus);
    } catch {
      setUser(null);
      try {
        const info = await apiRequest<{ companyName?: string; onboardingStatus?: OnboardingStatus }>(
          '/api/auth/company-info',
        );
        if (info.companyName) setCompanyName(info.companyName);
        if (info.onboardingStatus) setOnboardingStatus(info.onboardingStatus);
      } catch {
        // Keep default brand
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await apiRequest<{ user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setUser(data.user);
      await refreshSession();
      return data.user;
    },
    [refreshSession],
  );

  const ssoLogin = useCallback(
    async (provider: 'google' | 'okta' | 'azure_ad', email: string) => {
      const data = await apiRequest<{ user: AuthUser }>('/api/auth/sso', {
        method: 'POST',
        body: JSON.stringify({ provider, email }),
      });
      setUser(data.user);
      await refreshSession();
      return data.user;
    },
    [refreshSession],
  );

  const registerCompany = useCallback(async (payload: RegisterCompanyPayload) => {
    const data = await apiRequest<{
      user: AuthUser;
      companyName: string;
      onboardingStatus: OnboardingStatus;
    }>('/api/auth/register-company', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setUser(data.user);
    setCompanyName(data.companyName);
    setOnboardingStatus(data.onboardingStatus || 'COMPLETED');
    return data.user;
  }, []);

  const runCompanySetup = useCallback(
    async (payload: {
      action: 'CREATE_OR_RENAME' | 'SKIP' | 'ACCESS_EXISTING';
      companyName?: string;
      currency?: string;
      warehouseName?: string;
    }) => {
      const data = await apiRequest<{
        preferences: { companyName?: string; onboardingStatus?: OnboardingStatus };
      }>('/api/settings/company-setup', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (data.preferences.companyName) setCompanyName(data.preferences.companyName);
      if (data.preferences.onboardingStatus) setOnboardingStatus(data.preferences.onboardingStatus);
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
    }
  }, []);

  const can = useCallback(
    (permission: Permission) => hasPermission(user?.role as Role | undefined, permission),
    [user?.role],
  );

  const canAny = useCallback(
    (permissions: Permission[]) => hasAnyPermission(user?.role as Role | undefined, permissions),
    [user?.role],
  );

  const announce = useCallback((message: string) => {
    setLiveMessage('');
    requestAnimationFrame(() => setLiveMessage(message));
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        companyName,
        onboardingStatus,
        login,
        ssoLogin,
        registerCompany,
        runCompanySetup,
        logout,
        refreshSession,
        can,
        canAny,
        announce,
      }}
    >
      {children}
      <div className="visually-hidden" aria-live="polite" role="status">
        {liveMessage}
      </div>
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
