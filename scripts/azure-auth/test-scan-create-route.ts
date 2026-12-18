/** Offline Azure scan creation security tests; no network or database. */
import { strict as assert } from "node:assert";
import {
  AZURE_SESSION_COOKIE_NAME, createUnpersistedAzureSessionToken,
} from "../../src/security/azureSession.ts";
import { runAzureScanCreateRoute } from "../../src/server/data/azureScanCreateRoute.ts";
import type { CommittedSessionQuery } from "../../src/server/auth/postgresAuthSessionStore.ts";

const ORIGIN = "https://cbc.example";
const USER = "11111111-1111-4111-8111-111111111111";
const ORG = "22222222-2222-4222-8222-222222222222";
const FOREIGN = "33333333-3333-4333-8333-333333333333";
const SCAN = "44444444-4444-4444-8444-444444444444";
const { token, digest } = createUnpersistedAzureSessionToken();
const cookie = AZURE_SESSION_COOKIE_NAME + "=" + token;
const env = {
  CBC_AZURE_PUBLIC_ORIGIN: ORIGIN,
  CBC_AZURE_OIDC_ISSUER: "https://tenant.ciamlogin.com/tenant/v2.0",
  CBC_AZURE_OIDC_CLIENT_ID: "cbc-app",
  CBC_AZURE_OIDC_STATE_ACTIVE_KID: "k1",
  CBC_AZURE_OIDC_STATE_KEYS: "k1:" + Buffer.alloc(32, 7).toString("base64url"),
};
const payload = JSON.stringify({ input_type: "url", raw_input: "https://example.org/" });
const session = { o_user_id: USER, o_organization_id: ORG, o_role: "owner" };

type Options = {
  body?: string | Uint8Array; method?: string; url?: string;
  origin?: string | null; fetchSite?: string | null; cookie?: string;
  contentType?: string; contentLength?: string; contentEncoding?: string;
  env?: Record<string, string | undefined>;
  sessions?: Record<string, unknown>[]; create?: Record<string, unknown>[];
  contextOrg?: string; fail?: "session" | "context" | "create" | "commit" | "admission" | "expire";
  counts?: Record<string, unknown>[];
};
function fixture(options: Options = {}) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const events: string[] = [];
  const headers = new Headers();
  if (options.origin !== null) headers.set("origin", options.origin ?? ORIGIN);
  if (options.fetchSite !== null) headers.set("sec-fetch-site", options.fetchSite ?? "same-origin");
  if (options.cookie !== "") headers.set("cookie", options.cookie ?? cookie);
  if (options.contentType !== "") headers.set("content-type", options.contentType ?? "application/json");
  if (options.contentLength !== undefined) headers.set("content-length", options.contentLength);
  if (options.contentEncoding !== undefined) headers.set("content-encoding", options.contentEncoding);
  const request = new Request(options.url ?? ORIGIN + "/api/azure/scans", {
    method: options.method ?? "POST", headers,
    ...(options.method === "GET" ? {} : { body: options.body ?? payload }),
  });
  const deps = {
    env: options.env ?? env,
    async transaction<T>(fn: (client: CommittedSessionQuery) => Promise<T>): Promise<T> {
      events.push("BEGIN");
      try {
        const result = await fn({
          async query(sql, values) {
            calls.push({ sql, values });
            if (sql.includes("app_resolve_auth_session")) {
              events.push("session");
              if (options.fail === "session") throw new Error("SQL password=SECRET");
              return { rows: options.sessions ?? [session] };
            }
            if (sql.includes("set_config")) {
              events.push("context");
              if (options.fail === "context") throw new Error("SQL password=SECRET");
              return { rows: [{ user_id: USER, organization_id: options.contextOrg ?? ORG }] };
            }
            if (sql.includes("pg_advisory_xact_lock")) {
              events.push("lock");
              if (options.fail === "admission") throw new Error("SQL password=SECRET");
              return { rows: [{}] };
            }
            if (sql.includes("app_expire_stale_scans")) {
              events.push("expire");
              if (options.fail === "expire") throw new Error("SQL password=SECRET");
              return { rows: [{ expired: 0 }] };
            }
            if (sql.includes("scan_admission_counts")) {
              events.push("admission");
              return { rows: options.counts ?? [{ active: "0", user_minute: "0", org_hour: "0", user_oldest_age: null, org_oldest_age: null }] };
            }
            if (sql.includes("app_create_scan")) {
              events.push("create");
              if (options.fail === "create") throw new Error("SQL password=SECRET");
              return { rows: options.create ?? [{ id: SCAN }] };
            }
            throw new Error("Unexpected SQL");
          },
        });
        if (options.fail === "commit") throw new Error("COMMIT password=SECRET");
        events.push("COMMIT");
        return result;
      } catch (error) {
        events.push("ROLLBACK");
        throw error;
      }
    },
  };
  return { calls, events, run: () => runAzureScanCreateRoute(request, deps) };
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
  assert.equal(response.headers.get("vary"), "Cookie, Origin, Sec-Fetch-Site");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("set-cookie"), null);
  return response;
}
await check("C01 committed tenant-scoped scan creation returns only id and pending", async () => {
  const f = fixture(); const response = await status(f, 201);
  assert.deepEqual(await response.json(), { id: SCAN, status: "pending" });
  assert.deepEqual(f.events, ["BEGIN", "session", "context", "lock", "expire", "admission", "create", "COMMIT"]);
  assert.deepEqual(f.calls[0].values, [digest]);
  assert.deepEqual(f.calls[1].values, [USER, ORG]);
  assert.deepEqual(f.calls[5].values, ["url", "https://example.org/"]);
  assert.equal(f.calls[5].sql, "SELECT public.app_create_scan($1::text, $2::text) AS id");
  assert.ok(!JSON.stringify(f.calls).includes(token));
});
await check("C02 browser-supplied tenant and role cannot select a tenant", async () => {
  const f = fixture({ url: ORIGIN + "/api/azure/scans", body: JSON.stringify({ input_type: "url", raw_input: "https://example.org/?tenant=" + FOREIGN }) });
  await status(f, 201);
  assert.deepEqual(f.calls[1].values, [USER, ORG]);
  assert.deepEqual(f.calls[5].values, ["url", "https://example.org/?tenant=" + FOREIGN]);
});
await check("C03 missing cookie denies before SQL", async () => {
  const f = fixture({ cookie: "" }); await status(f, 401); assert.deepEqual(f.events, []);
});
await check("C04 duplicate session cookie denies before SQL", async () => {
  const f = fixture({ cookie: cookie + "; " + cookie }); await status(f, 401); assert.deepEqual(f.events, []);
});
await check("C05 expired or revoked session denies creation", async () => {
  const f = fixture({ sessions: [] }); await status(f, 401);
  assert.deepEqual(f.events, ["BEGIN", "session", "COMMIT"]);
});
await check("C06 DB-derived viewer role cannot create", async () => {
  const f = fixture({ sessions: [{ ...session, o_role: "viewer" }] });
  await status(f, 403); assert.ok(!f.events.includes("create"));
});
await check("C06a only database-supported writing roles can create scans", async () => {
  for (const role of ["owner", "admin", "member"]) {
    const f = fixture({ sessions: [{ ...session, o_role: role }] });
    await status(f, 201); assert.ok(f.events.includes("create"));
  }
});
await check("C06b unexpected but syntactically valid roles fail closed before scan creation", async () => {
  for (const role of ["analyst", "guest", "service", "owner_backup"]) {
    const f = fixture({ sessions: [{ ...session, o_role: role }] });
    await status(f, 403); assert.ok(!f.events.includes("create"));
  }
});
await check("C07 foreign or invalid session membership fails closed", async () => {
  const f = fixture({ contextOrg: FOREIGN }); await status(f, 503);
  assert.deepEqual(f.events, ["BEGIN", "session", "context", "ROLLBACK"]);
});
await check("C08 unknown or extra JSON member rejected before DB", async () => {
  const f = fixture({ body: '{"input_type":"url","raw_input":"x","organization_id":"' + FOREIGN + '"}' });
  await status(f, 400); assert.deepEqual(f.events, []);
});
await check("C09 duplicate JSON member rejected before DB", async () => {
  const f = fixture({ body: '{"input_type":"url","input_type":"email","raw_input":"x"}' });
  await status(f, 400); assert.deepEqual(f.events, []);
});
await check("C10 nested JSON and non-string values rejected", async () => {
  for (const body of ['{"input_type":"url","raw_input":{}}', '{"input_type":"url","raw_input":2}', '[]']) {
    const f = fixture({ body }); await status(f, 400); assert.deepEqual(f.events, []);
  }
});
await check("C11 order-independent valid JSON with whitespace accepted", async () => {
  const f = fixture({ body: ' { "raw_input" : "https://example.org/a", "input_type" : "url" } ' });
  await status(f, 201); assert.deepEqual(f.calls[5].values, ["url", "https://example.org/a"]);
});
await check("C12 invalid scan types, blank and NUL rejected", async () => {
  for (const [input_type, raw_input] of [["pdf", "x"], ["url", "  "], ["url", "a\0b"]]) {
    const f = fixture({ body: JSON.stringify({ input_type, raw_input }) });
    await status(f, 400); assert.deepEqual(f.events, []);
  }
});
await check("C13 raw scan input longer than 10000 rejected", async () => {
  const f = fixture({ body: JSON.stringify({ input_type: "url", raw_input: "a".repeat(10001) }) });
  await status(f, 400); assert.deepEqual(f.events, []);
});
await check("C14 oversized streaming body rejected without SQL", async () => {
  const f = fixture({ body: "a".repeat(12001) }); await status(f, 413); assert.deepEqual(f.events, []);
});
await check("C15 declared oversized body rejected before reading", async () => {
  const f = fixture({ contentLength: "12001" }); await status(f, 413); assert.deepEqual(f.events, []);
});
await check("C16 invalid Content-Length rejected", async () => {
  const f = fixture({ contentLength: "10, 20" }); await status(f, 400); assert.deepEqual(f.events, []);
});
await check("C17 invalid UTF-8 body rejected", async () => {
  const f = fixture({ body: new Uint8Array([0xff, 0xfe]) }); await status(f, 400); assert.deepEqual(f.events, []);
});
await check("C18 cross-site Origin rejected before SQL", async () => {
  const f = fixture({ origin: "https://evil.example" }); await status(f, 403); assert.deepEqual(f.events, []);
});
await check("C19 missing Origin rejected before SQL", async () => {
  const f = fixture({ origin: null }); await status(f, 403); assert.deepEqual(f.events, []);
});
await check("C20 cross-site Fetch Metadata rejected before SQL", async () => {
  const f = fixture({ fetchSite: "cross-site" }); await status(f, 403); assert.deepEqual(f.events, []);
});
// Gate 008C: request.url carries the bind origin in the standalone server (measured). A proxied same-origin POST
// must work; CSRF protection is the browser-set Origin header plus Fetch Metadata, which a proxy cannot fake.
await check("C21b proxied same-origin POST with internal request origin creates the scan", async () => {
  const f = fixture({ url: "http://0.0.0.0:3000/api/azure/scans" }); await status(f, 201);
  assert.deepEqual(f.calls[1].values, [USER, ORG]);
});
await check("C21c proxied POST with a cross-site Origin header is refused before SQL", async () => {
  for (const origin of ["https://evil.example", "http://0.0.0.0:3000", "null"]) {
    const f = fixture({ url: "http://0.0.0.0:3000/api/azure/scans", origin }); await status(f, 403); assert.deepEqual(f.events, []);
  }
});
await check("C21 wrong path and query rejected", async () => {
  for (const url of [ORIGIN + "/api/azure/scans/", ORIGIN + "/api/azure/scans?role=owner", "http://0.0.0.0:3000/api/azure/scans?org=x"]) {
    const f = fixture({ url }); await status(f, 403); assert.deepEqual(f.events, []);
  }
});
await check("C22 GET cannot create scans", async () => {
  const f = fixture({ method: "GET" }); await status(f, 405); assert.deepEqual(f.events, []);
});
await check("C23 wrong media type or encoded body rejected", async () => {
  for (const f of [fixture({ contentType: "text/plain" }), fixture({ contentEncoding: "gzip" })]) {
    await status(f, 415); assert.deepEqual(f.events, []);
  }
});
await check("C24 invalid server config fails closed", async () => {
  const f = fixture({ env: { ...env, CBC_AZURE_PUBLIC_ORIGIN: "https://evil.example/path" } });
  await status(f, 503); assert.deepEqual(f.events, []);
});
await check("C25 SQL and session failures sanitized", async () => {
  for (const fail of ["session", "context", "create"] as const) {
    const f = fixture({ fail }); const r = await status(f, 503);
    assert.ok(!(await r.text()).includes("SECRET"));
    assert.equal(f.events.at(-1), "ROLLBACK");
  }
});
await check("C26 COMMIT failure cannot return scan id", async () => {
  const f = fixture({ fail: "commit" }); const r = await status(f, 503);
  assert.ok(!(await r.text()).includes(SCAN));
  assert.equal(f.events.at(-1), "ROLLBACK");
});
await check("C27 malformed, ambiguous or uppercase DB scan IDs fail closed", async () => {
  for (const rows of [[], [{ id: SCAN }, { id: SCAN }], [{ id: "not-uuid" }], [{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa".toUpperCase() }]]) {
    const f = fixture({ create: rows }); await status(f, 503); assert.equal(f.events.at(-1), "ROLLBACK");
  }
});
await check("C28 hostile raw input is bound data, not SQL", async () => {
  const attack = "https://example.org/?q=%27%3B%20DROP%20TABLE%20scans%3B--";
  const f = fixture({ body: JSON.stringify({ input_type: "url", raw_input: attack }) });
  const r = await status(f, 201);
  assert.deepEqual(f.calls[5].values, ["url", attack]);
  assert.ok(!(await r.text()).includes(attack));
});
await check("C29 unsupported input types cannot create unprocessable outbox jobs", async () => {
  for (const input_type of ["domain", "email", "header", "signature", "batch"]) {
    const f = fixture({ body: JSON.stringify({ input_type, raw_input: "https://example.org/" }) });
    await status(f, 400); assert.deepEqual(f.events, []);
  }
});
await check("C30 private, metadata, reserved and IP targets rejected before database access", async () => {
  for (const raw_input of ["http://localhost/", "http://127.0.0.1/", "http://169.254.169.254/",
    "http://0x7f000001/", "http://10.0.0.1/", "http://[::1]/",
    "https://metadata.internal/", "https://foo.local/", "https://foo.test/",
    "https://example.com:8080/", "https://user:password@example.org/",
    "https://example.org/\\n", "https://example.org/\\\\@localhost/"]) {
    const f = fixture({ body: JSON.stringify({ input_type: "url", raw_input }) });
    await status(f, 400); assert.deepEqual(f.events, []);
  }
});
await check("C30a URL that expands past 2048 chars after canonicalization is rejected before database access", async () => {
  const f = fixture({ body: JSON.stringify({ input_type: "url", raw_input: "https://google.com/" + "é".repeat(400) }) });
  await status(f, 400); assert.deepEqual(f.events, []);
});
await check("C40 admission lock and counts use only DB-derived tenant and user, before create", async () => {
  const f = fixture(); await status(f, 201);
  assert.deepEqual(f.calls[2].values, [ORG]);
  assert.match(f.calls[2].sql, /pg_advisory_xact_lock/);
  assert.deepEqual(f.calls[3].values, [3600]);
  assert.equal(f.calls[3].sql, "SELECT public.app_expire_stale_scans($1::integer) AS expired");
  assert.deepEqual(f.calls[4].values, [ORG, USER]);
  assert.match(f.calls[4].sql, /organization_id = \$1::uuid/);
  assert.ok(!JSON.stringify(f.calls[4].values).includes(FOREIGN));
  assert.ok(!/status IN \('pending', 'processing'\)[^)]*created_at/.test(f.calls[4].sql.split("recent")[0]), "outstanding count must not be age-bounded");
});
for (const [name, counts, retry] of [
  ["C41 per-user rate limit (oldest counted scan is 20 s old)", { active: "0", user_minute: "10", org_hour: "10", user_oldest_age: 20, org_oldest_age: 20 }, "40"],
  ["C42 organization queue-depth limit (hint = one worker cadence)", { active: "10", user_minute: "0", org_hour: "10", user_oldest_age: null, org_oldest_age: 500 }, "300"],
  ["C42a oldest outstanding scan expires in 100 s: wait for that, not the full hint", { active: "10", active_oldest_age: 3500, user_minute: "0", org_hour: "10", user_oldest_age: null, org_oldest_age: 500 }, "100"],
  ["C42b outstanding scan already past expiry (expiry will free it): minimum 1 s", { active: "10", active_oldest_age: 9000, user_minute: "0", org_hour: "10", user_oldest_age: null, org_oldest_age: 500 }, "1"],
  ["C43 organization hourly limit (oldest counted scan is 10 min old)", { active: "0", user_minute: "0", org_hour: "60", user_oldest_age: null, org_oldest_age: 600 }, "3000"],
  ["C43a several limits: the LONGEST wait wins, never an immediate second 429", { active: "10", user_minute: "10", org_hour: "60", user_oldest_age: 10, org_oldest_age: 3000 }, "600"],
  ["C43b Retry-After is never 0 even at the window edge", { active: "0", user_minute: "10", org_hour: "10", user_oldest_age: 59.99, org_oldest_age: 59.99 }, "1"],
  ["C43c clock skew or old data is clamped to the window", { active: "0", user_minute: "10", org_hour: "10", user_oldest_age: 0, org_oldest_age: 0 }, "60"],
] as const) {
  await check(name + " returns 429 with Retry-After and creates nothing", async () => {
    const f = fixture({ counts: [counts] });
    const r = await f.run();
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("retry-after"), retry);
    assert.equal(r.headers.get("cache-control"), "private, no-store, max-age=0");
    const text = await r.text();
    assert.ok(!/\d/.test(text), "response must not disclose counts or limits");
    assert.ok(!f.events.includes("create"), "no scan may be created");
    assert.equal(f.events.at(-1), "COMMIT");
  });
}
await check("C44 just below every limit is admitted", async () => {
  const f = fixture({ counts: [{ active: "9", user_minute: "9", org_hour: "59", user_oldest_age: 1, org_oldest_age: 1 }] }); await status(f, 201);
});
await check("C45 malformed or missing admission counts fail closed with 503", async () => {
  for (const counts of [[{ active: "x", user_minute: "0", org_hour: "0" }], [{ active: "-1", user_minute: "0", org_hour: "0" }], [{ active: "0", user_minute: "0", org_hour: "0", org_oldest_age: "NaN" }], [{ active: "0", user_minute: "10", org_hour: "0", user_oldest_age: -5 }],
    [{ active: "0" }], [], [{ active: "0", user_minute: "0", org_hour: "0", user_oldest_age: null, org_oldest_age: null }, { active: "0" }]]) {
    const f = fixture({ counts }); await status(f, 503);
    assert.ok(!f.events.includes("create")); assert.equal(f.events.at(-1), "ROLLBACK");
  }
});
await check("C45b noncanonical count strings fail closed in every admission counter", async () => {
  for (const key of ["active", "user_minute", "org_hour"]) {
    for (const value of ["", " ", "\t", "\n", "0x0", "0b0", "0o0", "0e0", "+0", "-0", "00", "0.0", " 0", "0 ", "9007199254740992"]) {
      const f = fixture({ counts: [{ active: "0", user_minute: "0", org_hour: "0", [key]: value }] });
      await status(f, 503);
      assert.ok(!f.events.includes("create"), `${key}=${JSON.stringify(value)} must not create a scan`);
      assert.equal(f.events.at(-1), "ROLLBACK");
    }
  }
});
await check("C45c canonical PostgreSQL count strings and integer values remain accepted", async () => {
  for (const value of ["0", "1", "9", 0, 1, 9]) {
    const f = fixture({ counts: [{ active: value, user_minute: value, org_hour: value }] });
    await status(f, 201);
    assert.ok(f.events.includes("create"));
    assert.equal(f.events.at(-1), "COMMIT");
  }
});
await check("C46a stale-expiry failure is sanitized, fails closed and creates nothing", async () => {
  const f = fixture({ fail: "expire" }); const r = await status(f, 503);
  assert.ok(!(await r.text()).includes("SECRET")); assert.ok(!f.events.includes("create")); assert.equal(f.events.at(-1), "ROLLBACK");
});
await check("C46 admission lock failure is sanitized and creates nothing", async () => {
  const f = fixture({ fail: "admission" }); const r = await status(f, 503);
  assert.ok(!(await r.text()).includes("SECRET")); assert.ok(!f.events.includes("create"));
});
await check("C47 rejected inputs never reach admission or database", async () => {
  const f = fixture({ body: JSON.stringify({ input_type: "url", raw_input: "http://localhost/" }) });
  await status(f, 400); assert.deepEqual(f.events, []);
});
await check("C31 canonical URL stored without fragment and with normalized host", async () => {
  const f = fixture({ body: JSON.stringify({
    input_type: "url", raw_input: "https://Example.ORG/path?q=1#private-fragment",
  }) });
  await status(f, 201);
  assert.deepEqual(f.calls[5].values, ["url", "https://example.org/path?q=1"]);
});
await check("C32 oversized URL is rejected before creating a job", async () => {
  const f = fixture({ body: JSON.stringify({
    input_type: "url", raw_input: "https://example.org/" + "a".repeat(2048),
  }) });
  await status(f, 400); assert.deepEqual(f.events, []);
});
await check("C33 valid public HTTP and HTTPS URLs create pending scans", async () => {
  for (const raw_input of ["http://example.org/a", "https://example.org/?q=1"]) {
    const f = fixture({ body: JSON.stringify({ input_type: "url", raw_input }) });
    await status(f, 201);
    assert.equal(f.calls[5].values[1], raw_input);
  }
});
console.log("\n=== Azure scan creation: " + passed + " passed, " + failed + " failed ===");
process.exitCode = failed ? 1 : 0;
