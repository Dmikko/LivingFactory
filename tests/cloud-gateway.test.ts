import { createHash, randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { gateway } from "../apps/api/src/gateway";
const origin = "https://factory.example.test",
  api = "https://api.factory.example.test";
const headers = { host: new URL(api).host, origin };
it("binds a one-use OAuth flow to its browser and GitHub operator, protects writes and resumes the SSE cursor", async () => {
  const config = {
    origin,
    api,
    core: "http://core:8081",
    coreToken: randomBytes(32).toString("hex"),
    operatorIds: ["7"],
    clientId: "test-client",
    clientSecret: "test-only",
  };
  let identity = 8,
    challenge = "",
    cursor = "",
    lastAuth = "";
  const app = gateway(config, async (url, init) => {
    const path = String(url);
    if (path.endsWith("/access_token")) {
      const verifier = JSON.parse(String(init!.body)).code_verifier;
      expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
        challenge,
      );
      return Response.json({ access_token: "test-user-token" });
    }
    if (path.endsWith("/user"))
      return Response.json({ id: identity, type: "User" });
    const h = new Headers(init!.headers);
    lastAuth = h.get("authorization") ?? "";
    if (path.endsWith("/events")) {
      cursor = h.get("last-event-id") ?? "";
      return new Response("id: sample/8\nevent: snapshot\ndata: {}\n\n", {
        headers: { "content-type": "text/event-stream" },
      });
    }
    return Response.json({ ok: true });
  });
  const get = (url: string, extra = {}) =>
    app.inject({ method: "GET", url, headers: { ...headers, ...extra } });
  async function flow() {
    const login = await get("/api/auth/login");
    const target = new URL(login.headers.location!);
    challenge = target.searchParams.get("code_challenge")!;
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
    const cookie = login.cookies[0];
    return {
      url:
        "/api/auth/callback?code=test&state=" +
        target.searchParams.get("state"),
      browser: { cookie: cookie.name + "=" + cookie.value },
    };
  }
  try {
    expect((await get("/api/live/state")).statusCode).toBe(401);
    const approval = await app.inject({
      method: "POST",
      url: "/api/live/tasks/example/approve",
      headers,
      payload: { runId: "example-run" },
    });
    expect(approval.statusCode).toBe(401);
    expect(lastAuth).toBe("");
    const invalid = await flow();
    expect(
      (await get(invalid.url.replace("state=", "state=wrong"), invalid.browser))
        .statusCode,
    ).toBe(403);
    const denied = await flow();
    expect((await get(denied.url, denied.browser)).statusCode).toBe(403);
    identity = 7;
    const ok = await flow();
    const signed = await get(ok.url, ok.browser);
    expect(signed.statusCode).toBe(302);
    expect((await get(ok.url, ok.browser)).statusCode).toBe(403);
    const session = signed.cookies.find((c) => c.name === "__Host-lf-session")!;
    expect(session.secure && session.httpOnly).toBe(true);
    const auth = { cookie: session.name + "=" + session.value };
    expect((await get("/api/session", auth)).json()).toEqual({
      operator: true,
    });
    expect((await get("/api/admin", auth)).statusCode).toBe(404);
    for (const o of ["https://other.test", undefined])
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/live/tasks",
            headers: {
              host: headers.host,
              ...auth,
              ...(o ? { origin: o } : {}),
            },
            payload: {},
          })
        ).statusCode,
      ).toBe(403);
    const stream = await get("/api/live/events", {
      ...auth,
      "last-event-id": "sample/7",
      authorization: "Bearer browser-input",
    });
    expect(stream.body).toContain("id: sample/8");
    expect(cursor).toBe("sample/7");
    expect(lastAuth).toBe("Bearer " + config.coreToken);
    expect(stream.headers["access-control-allow-credentials"]).toBe("true");
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/logout",
          headers: { ...headers, ...auth },
          payload: {},
        })
      ).statusCode,
    ).toBe(204);
    expect((await get("/api/session", auth)).statusCode).toBe(401);
  } finally {
    await app.close();
  }
});
