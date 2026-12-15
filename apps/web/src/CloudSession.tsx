import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { apiFetch, apiOrigin, apiUrl } from "./network";
export function CloudSession({ children }: { children: ReactNode }) {
  const [state, set] = useState<
    "checking" | "signed-out" | "offline" | "authorized"
  >(apiOrigin ? "checking" : "authorized");
  useEffect(() => {
    if (!apiOrigin) return;
    let active = true;
    const check = async () => {
      try {
        const r = await apiFetch("/api/session");
        const operator = r.ok && (await r.json()).operator === true;
        if (active)
          set(
            operator
              ? "authorized"
              : r.status === 401 || r.status === 403
                ? "signed-out"
                : "offline",
          );
      } catch {
        if (active) set("offline");
      }
    };
    void check();
    const timer = setInterval(check, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  if (state === "authorized") return children;
  return (
    <main className="session-screen">
      <section className="panel session-panel">
        <h1 className="brand">
          <img src="/factory.svg" alt="" />
          Living Factory
        </h1>
        {state === "signed-out" ? (
          <>
            <p>Use your authorized GitHub account to open the Hub.</p>
            <a className="btn primary" href={apiUrl("/api/auth/login")}>
              Sign in with GitHub
            </a>
          </>
        ) : (
          <p role="status">
            {state === "checking"
              ? "Checking operator session…"
              : "The factory API is unavailable."}
          </p>
        )}
      </section>
    </main>
  );
}
