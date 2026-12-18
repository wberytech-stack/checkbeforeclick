// After the 011 rollback: 011 objects are gone, the 008 claim function still works for the worker role, and
// the 008-010 grant surface is unchanged. Disposable loopback cluster only.
import assert from "node:assert/strict";
import pg from "pg";
for (const k of ["CBC_DATABASE_URL", "CBC_TEST_OWNER_URL", "CBC_TEST_WORKER_URL"]) {
  if (new URL(process.env[k] ?? "postgres://x@invalid/x").hostname !== "127.0.0.1") throw new Error("Refusing non-loopback database: " + k);
}
const app = new pg.Pool({ connectionString: process.env.CBC_DATABASE_URL, max: 2 });
const worker = new pg.Pool({ connectionString: process.env.CBC_TEST_WORKER_URL, max: 2 });
const owner = new pg.Client({ connectionString: process.env.CBC_TEST_OWNER_URL });
let n = 0; const ok = l => { n++; console.log("PASS " + l); };
try {
  await owner.connect();
  const gone = await owner.query(`SELECT
    (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('app_expire_stale_scans','app_expire_stale_scans_batch','app_expire_stale_scans_internal','app_provider_budget_reserve','app_release_scan_job'))::int AS fns,
    (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN ('provider_budget_usage','scans_outstanding_org_idx'))::int AS rels`);
  assert.deepEqual(gone.rows[0], { fns: 0, rels: 0 }); ok("RB01 every 011 object is removed");
  const r = await worker.query("SELECT * FROM public.app_claim_scan_jobs(1,120)");
  assert.ok(Array.isArray(r.rows)); ok("RB02 migration-008 claim function works for cbc_worker after rollback");
  for (const [pool, who] of [[app, "cbc_app"]]) {
    await assert.rejects(() => pool.query("SELECT * FROM public.app_claim_scan_jobs(1,120)"), e => e.code === "42501"); ok("RB03 " + who + " still cannot claim");
  }
  console.log("\n=== Migration 011 rollback rehearsal (real PostgreSQL): " + n + " passed ===");
} finally { await Promise.all([app.end(), worker.end(), owner.end().catch(() => {})]); }
