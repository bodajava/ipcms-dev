"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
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
  const queryClient = useQueryClient();
  // Whose data the query cache holds. Query keys carry no user (a portal
  // summary is ['portal','summary'] for every customer), so the cache must
  // be emptied whenever the person behind it changes.
  const cachedFor = useRef<string | null>(null);

  const forgetCachedData = () => {
    void queryClient.cancelQueries();
    queryClient.clear();
  };

  // A silent refresh (after a 401) brings the current permissions with it;
  // taking them keeps hidden and shown controls in step with the server.
  // A refresh cookie another tab re-issued can belong to someone else.
  useEffect(
    () =>
      onSessionRefreshed((session) => {
        if (cachedFor.current && cachedFor.current !== session.user.id) {
          void queryClient.cancelQueries();
          queryClient.clear();
        }
        cachedFor.current = session.user.id;
        setUser(session.user);
      }),
    [queryClient],
  );

  // The in-memory access token doesn't survive a reload, so on mount we ask
  // the refresh cookie for a new one. A failure here just means "logged out".
  useEffect(() => {
    let cancelled = false;
    restoreSession()
      .then((session) => {
        if (cancelled) return;
        cachedFor.current = session?.user.id ?? null;
        setUser(session?.user ?? null);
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
      if (cachedFor.current !== session.user.id) forgetCachedData();
      cachedFor.current = session.user.id;
      setUser(session.user);
      // Returned so the caller can route by permissions (technicians land in
      // the field view, not the management dashboard).
      return session;
    },
    logout: async () => {
      try {
        await apiLogout();
      } finally {
        setUser(null);
        // The next person to sign in on this tab must not see this one's data.
        forgetCachedData();
        cachedFor.current = null;
      }
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
