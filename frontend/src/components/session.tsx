"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

import { api } from "@/lib/api";
import type { Role, Session } from "@/lib/types";
import { hardNavigate } from "@/lib/utils";

const RANK: Record<Role, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };

interface SessionContextValue {
  session: Session;
  refresh: () => Promise<void>;
  setSession: (s: Session) => void;
  can: (minimum: Role) => boolean;
  switchOrganization: (id: string) => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ initial, children }: { initial: Session; children: ReactNode }) {
  const [session, setSession] = useState(initial);

  const refresh = useCallback(async () => {
    setSession(await api.get<Session>("/auth/session"));
  }, []);

  const switchOrganization = useCallback(
    async (id: string) => {
      await api.post<Session>("/organizations/switch", { organization_id: id });
      hardNavigate("/dashboard"); // reload so no data from the previous organization stays in memory
    },
    [],
  );

  const logout = useCallback(async () => {
    await api.post("/auth/logout").catch(() => undefined);
    hardNavigate("/login");
  }, []);

  const can = useCallback((minimum: Role) => (session.role ? RANK[session.role] >= RANK[minimum] : false), [session.role]);

  return (
    <SessionContext.Provider value={{ session, refresh, setSession, can, switchOrganization, logout }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside SessionProvider");
  return ctx;
}
