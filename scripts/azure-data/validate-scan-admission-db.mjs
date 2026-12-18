// Real HTTP handler -> tenant session -> disposable PostgreSQL: tenant scan admission control.
// Verifies the per-organization advisory lock really serializes CONCURRENT submissions (offline mocks cannot),
// that limits are per tenant (one tenant cannot exhaust another's allowance), and that rejected requests
// create no scan and no outbox job. Loopback disposable cluster only; no external network.
import assert from "node:assert/strict";
import pg from "pg";
import { createUnpersistedAzureSessionToken, AZURE_SESSION_COOKIE_NAME } from "../../src/security/azureSession.ts";
import { runAzureScanCreateRoute } from "../../src/server/data/azureScanCreateRoute.ts";
import { ADMISSION_LIMITS } from "../../src/server/data/azureScanAdmission.ts";

for (const key of ["CBC_DATABASE_URL", "CBC_TEST_OWNER_URL"]) {
  const value = process.env[key];
  if (!value || new URL(value).hostname !== "127.0.0.1") throw new Error("Requires disposable loopback PostgreSQL: " + key);
}
const ORIGIN = "https://cbc.example";
const env = {
  CBC_AZURE_PUBLIC_ORIGIN: ORIGIN, CBC_AZURE_OIDC_ISSUER: process.env.CBC_TEST_ISSUER,
  CBC_AZURE_OIDC_CLIENT_ID: "cbc-test-client", CBC_AZURE_OIDC_STATE_ACTIVE_KID: "test",
  CBC_AZURE_OIDC_STATE_KEYS: "test:" + Buffer.alloc(32, 7).toString("base64url"),
};
const app = new pg.Pool({ connectionString: process.env.CBC_DATABASE_URL, max: 25 });
const owner = new pg.Client({ connectionString: process.env.CBC_TEST_OWNER_URL });
let passed = 0;
const check = (label, fn) => { fn(); passed++; console.log("PASS " + label); };

async function transaction(fn) {
  const c = await app.connect();
  try { await c.query("BEGIN"); const r = await fn(c); await c.query("COMMIT"); return r; }
  catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}
async function session(subject) {
  const signed = await app.query("SELECT * FROM public.app_sign_in($1,$2,$3,$4)", [process.env.CBC_TEST_ISSUER, subject, null, "Admission test"]);
  const { token, digest } = createUnpersistedAzureSessionToken();
  const ok = await app.query("SELECT public.app_create_auth_session($1,$2,$3,$4::bigint) AS ok",
    [process.env.CBC_TEST_ISSUER, subject, digest, Math.floor(Date.now() / 1000) + 3600]);
  assert.equal(ok.rows[0]?.ok, true);
  return { cookie: AZURE_SESSION_COOKIE_NAME + "=" + token, org: signed.rows[0].o_organization_id };
}
const submit = (cookie, n) => runAzureScanCreateRoute(new Request(ORIGIN + "/api/azure/scans", {
  method: "POST",
  headers: { cookie, origin: ORIGIN, "sec-fetch-site": "same-origin", "content-type": "application/json" },
  body: JSON.stringify({ input_type: "url", raw_input: "https://example.org/admission/" + n }),
}), { env, transaction });
const cap = Math.min(ADMISSION_LIMITS.perUserPerMinute, ADMISSION_LIMITS.activePerOrganization);

try {
  await owner.connect();
  const a = await session("admission-a"), b = await session("admission-b");
  assert.notEqual(a.org, b.org);

  const burst = await Promise.all(Array.from({ length: 40 }, (_, i) => submit(a.cookie, i)));
  const codes = burst.map(r => r.status);
  const created = codes.filter(c => c === 201).length, limited = codes.filter(c => c === 429).length;
  check("D01 40 concurrent submissions: exactly the limit is admitted, the rest get 429 (no race overshoot)", () => {
    assert.equal(created, cap); assert.equal(limited, 40 - cap); assert.equal(created + limited, 40);
  });
  const rows = await owner.query("SELECT count(*)::int AS n FROM public.scans WHERE organization_id=$1", [a.org]);
  const jobs = await owner.query("SELECT count(*)::int AS n FROM public.scan_job_outbox WHERE organization_id=$1", [a.org]);
  check("D02 rejected requests created no scan and no outbox job", () => {
    assert.equal(rows.rows[0].n, cap); assert.equal(jobs.rows[0].n, cap);
  });
  const rejected = burst.find(r => r.status === 429);
  check("D03 429 carries Retry-After, no-store and a generic body", async () => {});
  const wait = Number(rejected.headers.get("retry-after"));
  assert.ok(wait >= 1 && wait <= 300, "Retry-After must be a real, bounded wait: " + wait);
  assert.match(rejected.headers.get("cache-control") ?? "", /no-store/);
  assert.ok(!/\d/.test(await rejected.text()));

  const other = await submit(b.cookie, 1);
  check("D04 another tenant is unaffected by tenant A being at its limit", () => assert.equal(other.status, 201));

  // Regression: a pending scan 30 minutes old (queue backed up) must STILL count against the queue-depth cap.
  await owner.query("ALTER TABLE public.scans DISABLE TRIGGER USER");
  await owner.query("UPDATE public.scans SET created_at = now() - interval '30 minutes' WHERE organization_id=$1", [a.org]);
  await owner.query("ALTER TABLE public.scans ENABLE TRIGGER USER");
  const backed = await submit(a.cookie, 98);
  check("D04a pending scans 30 minutes old still hold the queue cap (no 15-minute escape hatch)", () => {
    assert.equal(backed.status, 429); assert.equal(backed.headers.get("retry-after"), "300");
  });
  // Outstanding scans past SCAN_EXPIRY_SECONDS are explicitly failed ("unknown") by stale recovery, which frees the slot
  // (worker outage must not lock a tenant out forever); the cap itself is age-independent.
  // The integrity trigger makes created_at immutable for every runtime path; only this disposable-cluster owner ages rows.
  await owner.query("ALTER TABLE public.scans DISABLE TRIGGER USER");
  await owner.query("UPDATE public.scans SET created_at = now() - interval '2 hours' WHERE organization_id=$1", [a.org]);
  await owner.query("ALTER TABLE public.scans ENABLE TRIGGER USER");
  const after = await submit(a.cookie, 99);
  const expired = await owner.query("SELECT count(*)::int AS n FROM public.scans WHERE organization_id=$1 AND status='failed' AND verdict='unknown'", [a.org]);
  check("D05 scans past expiry (worker outage) are failed as unknown and no longer block the tenant", () => {
    assert.equal(after.status, 201); assert.equal(expired.rows[0].n, cap);
  });
  console.log("\n=== Azure tenant scan admission (real PostgreSQL): " + passed + " passed ===");
} finally {
  await Promise.all([app.end(), owner.end().catch(() => {})]);
}
