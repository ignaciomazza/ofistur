// src/context/AuthContext.tsx
"use client";
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
} from "react";

const DBG =
  typeof window !== "undefined" && process.env.NEXT_PUBLIC_DEBUG_AUTH === "1";

function dlog(...args: unknown[]): void {
  if (DBG) console.log("[AUTH-DEBUG][AuthContext]", ...args);
}

interface AuthContextType {
  token: string | null;
  setToken: (token: string | null) => void;
  role: string | null;
  setRole: (role: string | null) => void;
  loading: boolean;
  canUseWebsites: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [token, setTokenState] = useState<string | null>(null);
  const [role, setRoleState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [canUseWebsites, setCanUseWebsites] = useState(false);
  const [sessionRefresh, setSessionRefresh] = useState(0);
  const sessionRequest = useRef<AbortController | null>(null);

  const setToken = (newToken: string | null) => {
    dlog("setToken()", { hasToken: !!newToken });
    sessionRequest.current?.abort();
    setCanUseWebsites(false);
    setTokenState(newToken);
    if (newToken) setSessionRefresh((refresh) => refresh + 1);
    else setLoading(false);
  };

  const setRole = (newRole: string | null) => {
    dlog("setRole()", { role: newRole });
    setRoleState(newRole);
  };

  useEffect(() => {
    const controller = new AbortController();
    sessionRequest.current = controller;
    const checkSession = async () => {
      dlog("checkSession() start");
      try {
        const res = await fetch("/api/auth/session", {
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        dlog("session response", {
          status: res.status,
          xAuthReason: res.headers.get("x-auth-reason"),
          xAuthSource: res.headers.get("x-auth-source"),
        });

        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as {
            token?: string | null;
            claims?: { can_use_websites?: boolean };
          };
          if (controller.signal.aborted) return;
          setTokenState(data.token ?? null);
          setCanUseWebsites(
            Boolean(data.token && data.claims?.can_use_websites === true),
          );

          const roleRes = await fetch("/api/user/role", {
            credentials: "include",
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          dlog("/api/user/role", {
            status: roleRes.status,
            xAuthReason: roleRes.headers.get("x-auth-reason"),
            xAuthSource: roleRes.headers.get("x-auth-source"),
          });

          if (roleRes.status === 401) {
            dlog("role 401 -> invalid session");
            setRoleState(null);
            setTokenState(null);
            setCanUseWebsites(false);
            document.cookie = `role=; Max-Age=0; path=/;`;
          } else if (roleRes.ok) {
            const roleData = (await roleRes.json().catch(() => ({}))) as {
              role?: string | null;
            };
            if (controller.signal.aborted) return;
            setRoleState(roleData.role ?? null);
            if (roleData.role)
              document.cookie = `role=${roleData.role}; path=/;`;
          } else {
            dlog("role non-ok (no 401), keeping token", roleRes.status);
            setRoleState(null);
          }
        } else {
          dlog("session not ok -> clear auth");
          setTokenState(null);
          setRoleState(null);
          setCanUseWebsites(false);
          document.cookie = `role=; Max-Age=0; path=/;`;
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("[AUTH-DEBUG][AuthContext] session error:", error);
        setTokenState(null);
        setRoleState(null);
        setCanUseWebsites(false);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
        dlog("checkSession() end");
      }
    };

    void checkSession();
    return () => controller.abort();
  }, [sessionRefresh]);

  return (
    <AuthContext.Provider
      value={{ token, setToken, role, setRole, loading, canUseWebsites }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth debe ser utilizado dentro de un AuthProvider");
  }
  return context;
};
