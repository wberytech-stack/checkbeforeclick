/** Offline Azure session-status route tests. No real database or network. */
import { strict as assert } from "node:assert";
import { AZURE_SESSION_COOKIE_NAME, createUnpersistedAzureSessionToken } from "../../src/security/azureSession.ts";
import { runAzureSessionStatusRoute } from "../../src/server/auth/azureSessionStatusRoute.ts";
import type { CommittedSessionQuery } from "../../src/server/auth/postgresAuthSessionStore.ts";

const USER = "11111111-1111-4111-8111-111111111111";
const ORG = "22222222-2222-4222-8222-222222222222";
const { token, digest } = createUnpersistedAzureSessionToken();
const cookie = AZURE_SESSION_COOKIE_NAME + "=" + token;
type Options = {
  method?: string; url?: string; cookie?: string;
  sessions?: Record<string, unknown>[]; fail?: "session" | "context" | "account" | "commit";
  accountRows?: Record<string, unknown>[];
};
function fixture(options: Options = {}) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const events: string[] = [];
  const request = new Request(options.url ?? "https://cbc.example/api/azure/session", {
    method: options.method ?? "GET",
    headers: options.cookie === undefined ? { cookie } : options.cookie ? { cookie: options.cookie } : {},
  });
  const deps = {
    async transaction<T>(fn: (client: CommittedSessionQuery) => Promise<T>): Promise<T> {
      events.push("BEGIN");
      try {
        const result = await fn({
          async query(sql, values) {
            calls.push({ sql, values });
            if (sql.includes("app_resolve_auth_session")) {
              events.push("session");
              if (options.fail === "session") throw Error("SECRET session");
              return { rows: options.sessions ?? [{ o_user_id: USER, o_organization_id: ORG, o_role: "owner" }] };
            }
            if (sql.includes("set_config")) {
              events.push("context");
              if (options.fail === "context") throw Error("SECRET context");
              return { rows: [{ user_id: USER, organization_id: ORG }] };
            }
            if (sql.includes("public.user_identities")) {
              events.push("account");
              if (options.fail === "account") throw Error("SECRET account");
              return { rows: options.accountRows ?? [{ name: "Ada Lovelace", email: "ada@example.com" }] };
            }
            throw Error("Unexpected query");
          },
        });
        if (options.fail === "commit") throw Error("SECRET commit");
        events.push("COMMIT");
        return result;
      } catch (error) {
        events.push("ROLLBACK");
        throw error;
      }
    },
  };
  return { calls, events, run: () => runAzureSessionStatusRoute(request, deps) };
}
let passed = 0, failed = 0;
async function check(name: string, fn: () => Promise<void>) {
  try { await fn(); passed++; console.log("PASS " + name); }
  catch (error) { failed++; console.error("FAIL " + name + ": " + String(error)); }
}
async function status(f: ReturnType<typeof fixture>, code: number) {
  const response = await f.run();
  assert.equal(response.status, code);
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("vary"), "Cookie");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("set-cookie"), null);
  return response;
}
await check("S01 live session reports authenticated, committed before response", async () => {
  const f = fixture(); const r = await status(f, 200);
  assert.deepEqual(f.events, ["BEGIN", "session", "context", "account", "COMMIT"]);
  assert.deepEqual(await r.json(), { authenticated: true, account: { name: "Ada Lovelace", email: "ada@example.com" } });
});
await check("S02 body never carries user, organization or identity IDs, role or digest", async () => {
  const f = fixture({ accountRows: [{ name: "Ada", email: "ada@example.com", user_id: USER, organization_id: ORG, role: "owner" }] });
  const text = await (await status(f, 200)).text();
  for (const secret of [USER, ORG, "owner", digest, token]) assert.ok(!text.includes(secret));
});
await check("S03 only the cookie digest and DB-derived IDs reach SQL", async () => {
  const f = fixture(); await status(f, 200);
  assert.deepEqual(f.calls[0].values, [digest]);
  assert.deepEqual(f.calls[1].values, [USER, ORG]);
  assert.deepEqual(f.calls[2].values, [USER]);
  assert.ok(!JSON.stringify(f.calls).includes(token));
});
await check("S03b the account read runs after the tenant context, in the same transaction", async () => {
  const f = fixture(); await status(f, 200);
  assert.ok(f.calls[1].sql.includes("set_config") && f.calls[2].sql.includes("public.users u"));
  assert.ok(/WHERE u\.id = \$1$/.test(f.calls[2].sql));
});
await check("S12 no profile row gives null name and email, still signed in", async () => {
  const r = await status(fixture({ accountRows: [] }), 200);
  assert.deepEqual(await r.json(), { authenticated: true, account: { name: null, email: null } });
});
await check("S13 control characters, blanks, oversize and non-email values become null or are stripped", async () => {
  const r1 = await status(fixture({ accountRows: [{ name: "  Ada\u0007 L  ", email: "not-an-email" }] }), 200);
  assert.deepEqual(await r1.json(), { authenticated: true, account: { name: "Ada L", email: null } });
  const r2 = await status(fixture({ accountRows: [{ name: "x".repeat(201), email: "a@" + "b".repeat(320) }] }), 200);
  assert.deepEqual(await r2.json(), { authenticated: true, account: { name: null, email: null } });
  const r3 = await status(fixture({ accountRows: [{ name: 42, email: { x: 1 } }] }), 200);
  assert.deepEqual(await r3.json(), { authenticated: true, account: { name: null, email: null } });
});
await check("S14 more than one row is treated as no profile", async () => {
  const r = await status(fixture({ accountRows: [{ name: "A", email: "a@x.io" }, { name: "B", email: "b@x.io" }] }), 200);
  assert.deepEqual(await r.json(), { authenticated: true, account: { name: null, email: null } });
});
await check("S15 a signed-out response never runs the account query", async () => {
  const f = fixture({ sessions: [] }); await status(f, 200);
  assert.ok(!f.events.includes("account"));
});
await check("S04 no cookie is signed out without SQL", async () => {
  const f = fixture({ cookie: "" }); const r = await status(f, 200);
  assert.deepEqual(await r.json(), { authenticated: false }); assert.deepEqual(f.events, []);
});
await check("S05 duplicate cookie is signed out without SQL", async () => {
  const f = fixture({ cookie: cookie + "; " + cookie }); const r = await status(f, 200);
  assert.deepEqual(await r.json(), { authenticated: false }); assert.deepEqual(f.events, []);
});
await check("S06 expired or revoked session is signed out", async () => {
  const f = fixture({ sessions: [] }); const r = await status(f, 200);
  assert.deepEqual(await r.json(), { authenticated: false });
  assert.deepEqual(f.events, ["BEGIN", "session", "COMMIT"]);
});
await check("S07 malformed cookie value is signed out without SQL", async () => {
  const f = fixture({ cookie: AZURE_SESSION_COOKIE_NAME + "=not-a-token" }); const r = await status(f, 200);
  assert.deepEqual(await r.json(), { authenticated: false }); assert.deepEqual(f.events, []);
});
await check("S08 POST denied without DB access", async () => {
  const f = fixture({ method: "POST" }); await status(f, 405); assert.deepEqual(f.events, []);
});
await check("S09 query selector denied before DB access", async () => {
  const f = fixture({ url: "https://cbc.example/api/azure/session?organization_id=" + ORG });
  await status(f, 400); assert.deepEqual(f.events, []);
});
await check("S10 wrong path denied", async () => {
  const f = fixture({ url: "https://cbc.example/api/azure/history" }); await status(f, 400); assert.deepEqual(f.events, []);
});
for (const fail of ["session", "context", "account", "commit"] as const) {
  await check(`S11 ${fail} failure is 503, not signed out, and leaks nothing`, async () => {
    const f = fixture({ fail }); const r = await status(f, 503); const text = await r.text();
    assert.ok(!text.includes("SECRET")); assert.ok(!text.includes("authenticated"));
    assert.ok(f.events.includes("ROLLBACK"));
  });
}
console.log(`\nAzure session status: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
