// Real worker core against the disposable cluster with an offline provider mock: provider-budget exhaustion
// must not create an unbounded, resource-consuming retry loop, burn retry attempts, or fabricate outcomes.
import assert from "node:assert/strict";
import pg from "pg";
import { ATTEST_WORKER_ROLE } from "../../src/server/workers/azureWorkerRuntime.ts";
import { runAzureScanWorkerBatch } from "../../src/server/workers/azureScanWorker.ts";

for (const k of ["CBC_DATABASE_URL", "CBC_TEST_OWNER_URL", "CBC_TEST_WORKER_URL"]) {
  if (new URL(process.env[k] ?? "postgres://x@invalid/x").hostname !== "127.0.0.1") throw new Error("Refusing non-loopback database: " + k);
}
const app = new pg.Pool({ connectionString: process.env.CBC_DATABASE_URL, max: 3 });
const worker = new pg.Pool({ connectionString: process.env.CBC_TEST_WORKER_URL, max: 3 });
const owner = new pg.Client({ connectionString: process.env.CBC_TEST_OWNER_URL });
let passed = 0, failed = 0;
async function check(label, fn) { try { await fn(); passed++; console.log("PASS " + label); } catch (e) { failed++; console.error("FAIL " + label + ": " + String(e)); } }
const ok = { status: "complete", verdict: "suspicious", riskScore: 50, confidenceScore: 70, explanation: null, recommendedAction: null,
  durationMs: 5, vendorResults: [{ vendor_name: "mock", verdict: "suspicious" }], evidenceItems: [] };
const state = async id => (await owner.query("SELECT s.status, s.verdict, j.state AS job, j.attempt_count AS attempts FROM public.scans s JOIN public.scan_job_outbox j ON j.scan_id=s.id WHERE s.id=$1", [id])).rows[0];

try {
  await owner.connect();
  await owner.query("UPDATE public.scan_job_outbox SET state='done', lease_token=NULL, leased_until=NULL, completed_at=now() WHERE state <> 'done'");
  await owner.query("DELETE FROM public.provider_budget_usage");
  const s = await app.query("SELECT * FROM public.app_sign_in($1,$2,$3,$4)", [process.env.CBC_TEST_ISSUER, "loop-user", "loop@example.test", "Loop"]);
  const who = { user: s.rows[0].o_user_id, org: s.rows[0].o_organization_id };
  const c = await app.connect();
  let id;
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.current_user_id',$1,true),set_config('app.current_organization_id',$2,true)", [who.user, who.org]);
    id = (await c.query("SELECT public.app_create_scan('url','https://example.org/loop') AS id")).rows[0].id; await c.query("COMMIT");
  } finally { c.release(); }

  let provider = 0; const events = [];
  const options = { batchSize: 1, expireAfterSeconds: 3600, budget: { provider: "webrisk", dailyCap: 0, monthlyCap: 0 }, onEvent: e => events.push(e) };
  const run = () => runAzureScanWorkerBatch(worker, async () => { provider++; return ok; }, options);

  await check("L01 exhausted budget: 30 consecutive worker runs make zero provider calls and never burn an attempt", async () => {
    for (let i = 0; i < 30; i++) await run();
    assert.equal(provider, 0);
    assert.deepEqual(await state(id), { status: "pending", verdict: null, job: "ready", attempts: 0 });
    assert.equal(events.filter(e => e === "budget_denied").length, 30);
    const usage = await owner.query("SELECT count(*)::int AS n FROM public.provider_budget_usage");
    assert.equal(usage.rows[0].n, 0, "denied reservations consume no budget");
  });
  await check("L02 the loop is bounded in TIME: a scan starved by the budget past expiry fails explicitly as unknown, then costs nothing", async () => {
    await owner.query("ALTER TABLE public.scans DISABLE TRIGGER USER");
    await owner.query("UPDATE public.scans SET created_at = now() - interval '2 hours' WHERE id=$1", [id]);
    await owner.query("ALTER TABLE public.scans ENABLE TRIGGER USER");
    const summary = await run();
    assert.equal(summary.expired, 1); assert.equal(summary.claimed, 0);
    assert.deepEqual(await state(id), { status: "failed", verdict: "unknown", job: "done", attempts: 0 });
    events.length = 0;
    for (let i = 0; i < 5; i++) assert.equal((await run()).claimed, 0);
    assert.equal(provider, 0); assert.equal(events.length, 0, "no further work, no events");
  });
  await check("L03 once the budget allows, the next job is processed exactly once and reserves exactly one unit", async () => {
    const c2 = await app.connect(); let id2;
    try {
      await c2.query("BEGIN");
      await c2.query("SELECT set_config('app.current_user_id',$1,true),set_config('app.current_organization_id',$2,true)", [who.user, who.org]);
      id2 = (await c2.query("SELECT public.app_create_scan('url','https://example.org/loop2') AS id")).rows[0].id; await c2.query("COMMIT");
    } finally { c2.release(); }
    const sum = await runAzureScanWorkerBatch(worker, async () => { provider++; return ok; }, { ...options, budget: { provider: "webrisk", dailyCap: 5, monthlyCap: 5 } });
    assert.equal(sum.completed, 1); assert.equal(provider, 1);
    assert.equal((await state(id2)).status, "complete");
    const u = await owner.query("SELECT units FROM public.provider_budget_usage WHERE period_kind='day'");
    assert.equal(u.rows[0].units, 1);
  });
  await check("L04 the worker role attestation (real SQL) reports migration 011 present and the role least-privileged", async () => {
    const r = (await worker.query(ATTEST_WORKER_ROLE)).rows[0];
    assert.equal(r.schema_011, true); assert.equal(r.role, "cbc_worker");
    for (const k of ["rolsuper", "rolcreatedb", "rolcreaterole", "rolbypassrls", "web_member", "scan_write", "evidence_write", "vendor_write", "outbox_access"]) assert.equal(r[k], false, k);
  });
  console.log("\n=== Worker budget-exhaustion loop (real PostgreSQL): " + passed + " passed, " + failed + " failed ===");
  if (failed) process.exitCode = 1;
} finally {
  await Promise.all([app.end(), worker.end(), owner.end().catch(() => {})]);
}
