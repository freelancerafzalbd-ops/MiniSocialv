import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, setAuthToken } from '../services/api';
import type { InstallStatus, PublicSettings, User } from '../types';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  settings: PublicSettings | null;
  installStatus: InstallStatus | null;
  refreshUser: () => Promise<void>;
  refreshBootstrap: () => Promise<void>;
  setSession: (token: string, user: User) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [installStatus, setInstallStatus] = useState<InstallStatus | null>(null);

  const refreshBootstrap = useCallback(async () => {
    try {
      const [settingsRes, installRes] = await Promise.all([
        api.get('/public/settings'),
        api.get('/install/status'),
      ]);
      setSettings(settingsRes.data.data);
      setInstallStatus(installRes.data.data);
    } catch {
      // Offline or unreachable fallback handled gracefully by UI
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const res = await api.get('/auth/me');
      setUser(res.data.data);
    } catch {
      setAuthToken(null);
      setUser(null);
    }
  }, []);

  useEffect(() => {
    void refreshBootstrap();
  }, [refreshBootstrap]);

  const setSession = useCallback((token: string, nextUser: User) => {
    setAuthToken(token);
    setUser(nextUser);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Ignore logout network error
    }
    setAuthToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, settings, installStatus, refreshUser, refreshBootstrap, setSession, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
