"use client";

import { createContext, useContext, useEffect, useState } from "react";
import {
  login as apiLogin,
  logout as apiLogout,
  onSessionRefreshed,
  restoreSession,
  type AuthUser,
  type SessionResponse,
} from "@/lib/api";

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<SessionResponse>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // A silent refresh (after a 401) brings the current permissions with it;
  // taking them keeps hidden and shown controls in step with the server.
  useEffect(() => onSessionRefreshed((session) => setUser(session.user)), []);

  // The in-memory access token doesn't survive a reload, so on mount we ask
  // the refresh cookie for a new one. A failure here just means "logged out".
  useEffect(() => {
    let cancelled = false;
    restoreSession()
      .then((session) => {
        if (!cancelled) setUser(session?.user ?? null);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const value: AuthContextValue = {
    user,
    isLoading,
    login: async (email, password) => {
      const session = await apiLogin(email, password);
      setUser(session.user);
      // Returned so the caller can route by permissions (technicians land in
      // the field view, not the management dashboard).
      return session;
    },
    logout: async () => {
      await apiLogout();
      setUser(null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
