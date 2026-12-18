// Disposable-loopback PostgreSQL suite for migration 011: stale-scan expiry, tenant-fair claiming,
// platform provider budget. No external network; loopback disposable cluster only.
import assert from "node:assert/strict";
import pg from "pg";

for (const k of ["CBC_DATABASE_URL", "CBC_TEST_OWNER_URL", "CBC_TEST_WORKER_URL"]) {
  if (new URL(process.env[k] ?? "postgres://x@invalid/x").hostname !== "127.0.0.1") throw new Error("Refusing non-loopback database: " + k);
}
const app = new pg.Pool({ connectionString: process.env.CBC_DATABASE_URL, max: 4 });
const worker = new pg.Pool({ connectionString: process.env.CBC_TEST_WORKER_URL, max: 8 });
const owner = new pg.Client({ connectionString: process.env.CBC_TEST_OWNER_URL });
let passed = 0, failed = 0;
async function check(label, fn) {
  try { await fn(); passed++; console.log("PASS " + label); } catch (e) { failed++; console.error("FAIL " + label + ": " + String(e)); }
}
const code = async fn => { try { await fn(); return null; } catch (e) { return e.code ?? "unexpected"; } };
async function signIn(subject) {
  const r = await app.query("SELECT * FROM public.app_sign_in($1,$2,$3,$4)", [process.env.CBC_TEST_ISSUER, subject, subject + "@example.test", "Expiry test"]);
  return { user: r.rows[0].o_user_id, org: r.rows[0].o_organization_id };
}
async function tenant(who, fn) {
  const c = await app.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.current_user_id',$1,true),set_config('app.current_organization_id',$2,true)", [who.user, who.org]);
    const r = await fn(c); await c.query("COMMIT"); return r;
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}
const create = (who, raw) => tenant(who, async c => (await c.query("SELECT public.app_create_scan($1,$2) AS id", ["url", raw])).rows[0].id);
const age = async (id, interval) => {
  await owner.query("ALTER TABLE public.scans DISABLE TRIGGER USER");
  await owner.query("UPDATE public.scans SET created_at = now() - $2::interval WHERE id = $1", [id, interval]);
  await owner.query("ALTER TABLE public.scans ENABLE TRIGGER USER");
};
const scan = async id => (await owner.query(
  "SELECT s.status, s.verdict, j.state AS job FROM public.scans s LEFT JOIN public.scan_job_outbox j ON j.scan_id = s.id WHERE s.id = $1", [id])).rows[0];

try {
  await owner.connect();
  const a = await signIn("exp-a"), b = await signIn("exp-b"), c3 = await signIn("exp-c");

  // ---------- expiry ----------
  const old = await create(a, "https://example.org/old"), fresh = await create(a, "https://example.org/fresh");
  const foreignOld = await create(b, "https://example.org/b-old");
  await age(old, "2 hours"); await age(foreignOld, "2 hours");
  const n = await tenant(a, c => c.query("SELECT public.app_expire_stale_scans(3600) AS n")).then(r => r.rows[0].n);
  await check("E01 tenant expiry fails only this tenant's stale scan, explicitly 'unknown', never 'safe'", async () => {
    assert.equal(n, 1);
    const s = await scan(old);
    assert.deepEqual(s, { status: "failed", verdict: "unknown", job: "done" });
  });
  await check("E02 fresh scan untouched; another tenant's stale scan untouched (RLS/tenant-derived)", async () => {
    assert.equal((await scan(fresh)).status, "pending");
    assert.equal((await scan(foreignOld)).status, "pending");
  });
  await check("E03 expiry without tenant context fails closed; arguments are validated", async () => {
    const c = await app.connect();
    try {
      assert.equal(await code(() => c.query("SELECT public.app_expire_stale_scans(3600)")), "28000");
      assert.equal(await code(() => tenant(a, x => x.query("SELECT public.app_expire_stale_scans(10)"))), "22023");
      assert.equal(await code(() => tenant(a, x => x.query("SELECT public.app_expire_stale_scans(NULL)"))), "22023");
    } finally { c.release(); }
  });
  await check("E04 a scan under an unexpired worker lease is never expired", async () => {
    const id = await create(c3, "https://example.org/leased");
    await age(id, "3 hours");
    const claimed = (await worker.query("SELECT * FROM public.app_claim_scan_jobs(10,120)")).rows.find(r => r.o_scan_id === id);
    assert.ok(claimed, "stale job should be claimable");
    const expired = (await tenant(c3, x => x.query("SELECT public.app_expire_stale_scans(3600) AS n"))).rows[0].n;
    assert.equal(expired, 0);
    assert.equal((await scan(id)).status, "pending");
    // Once the lease lapses, it becomes expirable.
    await owner.query("UPDATE public.scan_job_outbox SET leased_until = now() - interval '1 second' WHERE scan_id = $1", [id]);
    assert.equal((await tenant(c3, x => x.query("SELECT public.app_expire_stale_scans(3600) AS n"))).rows[0].n, 1);
    assert.deepEqual(await scan(id), { status: "failed", verdict: "unknown", job: "done" });
  });
  await check("E05 worker batch expiry is platform-wide and bounded; internal helper is not callable by app roles", async () => {
    // E04's wide claim leased this stale job too; let that lease lapse so it is expirable.
    await owner.query("UPDATE public.scan_job_outbox SET leased_until = now() - interval '1 second' WHERE scan_id = $1 AND state = 'leased'", [foreignOld]);
    const batch = (await worker.query("SELECT public.app_expire_stale_scans_batch(3600, 50) AS n")).rows[0].n;
    assert.equal(batch, 1); // b's stale scan
    assert.equal((await scan(foreignOld)).status, "failed");
    assert.equal(await code(() => worker.query("SELECT public.app_expire_stale_scans_internal(NULL,3600,5)")), "42501");
    assert.equal(await code(() => app.query("SELECT public.app_expire_stale_scans_internal(NULL,3600,5)")), "42501");
    assert.equal(await code(() => app.query("SELECT public.app_expire_stale_scans_batch(3600,5)")), "42501");
    assert.equal(await code(() => worker.query("SELECT public.app_expire_stale_scans(3600)")), "42501");
  });
  await check("E06 an expired scan cannot later be completed by a stale lease (terminal immutability)", async () => {
    const r = await worker.query("SELECT public.app_complete_scan_job($1,$2,'complete','safe',1,90,null,null,10,'[]'::jsonb,'[]'::jsonb) AS ok",
      [old, "00000000-0000-0000-0000-000000000000"]);
    assert.equal(r.rows[0].ok, false);
    assert.equal((await scan(old)).verdict, "unknown");
  });

  // ---------- fairness ----------
  await owner.query("UPDATE public.scan_job_outbox SET state='done', lease_token=NULL, leased_until=NULL, completed_at=now() WHERE state <> 'done'");
  const heavy = await signIn("fair-heavy"), light = await signIn("fair-light");
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push(["heavy", await create(heavy, "https://example.org/h" + i)]);
  ids.push(["light", await create(light, "https://example.org/l0")]);
  // Make the heavy tenant strictly older so global FIFO would serve all six heavy jobs first.
  for (const [who, id] of ids) {
    await owner.query("UPDATE public.scan_job_outbox SET created_at = now() - interval '1 hour' WHERE scan_id=$1", [id]);
    if (who === "light") await owner.query("UPDATE public.scan_job_outbox SET created_at = now() WHERE scan_id=$1", [id]);
  }
  await check("F01 a newer tenant is served in the first round despite another tenant's older backlog", async () => {
    const got = (await worker.query("SELECT * FROM public.app_claim_scan_jobs(2,120)")).rows;
    assert.equal(got.length, 2);
    assert.equal(new Set(got.map(r => r.o_organization_id)).size, 2, "two distinct tenants in the first two claims");
    assert.ok(got.some(r => r.o_organization_id === light.org));
  });
  await check("F02 claiming never double-claims under concurrency", async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => worker.query("SELECT * FROM public.app_claim_scan_jobs(3,120)")));
    const all = results.flatMap(r => r.rows.map(x => x.o_scan_id));
    assert.equal(new Set(all).size, all.length);
    assert.equal(all.length, 5, "remaining heavy jobs claimed exactly once");
  });

  // ---------- provider budget ----------
  await check("B01 reservations stop at the daily cap; denial consumes nothing", async () => {
    const r = [];
    for (let i = 0; i < 5; i++) r.push((await worker.query("SELECT public.app_provider_budget_reserve('webrisk',1,3,100) AS ok")).rows[0].ok);
    assert.deepEqual(r, [true, true, true, false, false]);
    const used = await owner.query("SELECT units FROM public.provider_budget_usage WHERE provider='webrisk' AND period_kind='day'");
    assert.equal(used.rows[0].units, 3);
  });
  await check("B02 monthly cap is independent and enforced; concurrent reservations never overshoot", async () => {
    await owner.query("DELETE FROM public.provider_budget_usage");
    const res = await Promise.all(Array.from({ length: 20 }, () => worker.query("SELECT public.app_provider_budget_reserve('webrisk',1,1000,7) AS ok")));
    assert.equal(res.filter(r => r.rows[0].ok).length, 7);
  });
  await check("B03 invalid input and out-of-ceiling caps are rejected; app role and tables are denied", async () => {
    assert.equal(await code(() => worker.query("SELECT public.app_provider_budget_reserve('Bad Name',1,1,1)")), "22023");
    assert.equal(await code(() => worker.query("SELECT public.app_provider_budget_reserve('webrisk',0,1,1)")), "22023");
    assert.equal(await code(() => worker.query("SELECT public.app_provider_budget_reserve('webrisk',1,100001,1)")), "22023");
    assert.equal(await code(() => app.query("SELECT public.app_provider_budget_reserve('webrisk',1,1,1)")), "42501");
    assert.equal(await code(() => worker.query("SELECT * FROM public.provider_budget_usage")), "42501");
    assert.equal(await code(() => app.query("SELECT * FROM public.provider_budget_usage")), "42501");
  });
  await check("E07 viewers cannot expire scans; the tenant path rejects any age below one hour", async () => {
    const v = await signIn("viewer-v");
    await owner.query("UPDATE public.memberships SET role='viewer' WHERE user_id=$1 AND organization_id=$2", [v.user, v.org]);
    assert.equal(await code(() => tenant(v, x => x.query("SELECT public.app_expire_stale_scans(3600)"))), "42501");
    await owner.query("UPDATE public.memberships SET role='member' WHERE user_id=$1 AND organization_id=$2", [v.user, v.org]);
    assert.equal(await code(() => tenant(v, x => x.query("SELECT public.app_expire_stale_scans(300)"))), "22023");
    assert.equal(await code(() => tenant(v, x => x.query("SELECT public.app_expire_stale_scans(3600)"))), null);
  });
  await check("R01 release is lease-bound, refunds the attempt, returns the job to ready and rejects stale/foreign tokens", async () => {
    const who = await signIn("release-x");
    const id = await create(who, "https://example.org/rel");
    const job = (await worker.query("SELECT * FROM public.app_claim_scan_jobs(10,120)")).rows.find(r => r.o_scan_id === id);
    assert.ok(job); assert.equal(job.o_attempt_count, 1);
    const bad = (await worker.query("SELECT public.app_release_scan_job($1,$2) AS ok", [id, "00000000-0000-0000-0000-000000000001"])).rows[0].ok;
    assert.equal(bad, false);
    assert.equal((await worker.query("SELECT public.app_release_scan_job($1,$2) AS ok", [id, job.o_lease_token])).rows[0].ok, true);
    assert.equal((await worker.query("SELECT public.app_release_scan_job($1,$2) AS ok", [id, job.o_lease_token])).rows[0].ok, false);
    const row = (await owner.query("SELECT state, attempt_count, lease_token FROM public.scan_job_outbox WHERE scan_id=$1", [id])).rows[0];
    assert.deepEqual(row, { state: "ready", attempt_count: 0, lease_token: null });
    assert.equal(await code(() => app.query("SELECT public.app_release_scan_job($1,$2)", [id, job.o_lease_token])), "42501");
    const again = (await worker.query("SELECT * FROM public.app_claim_scan_jobs(10,120)")).rows.find(r => r.o_scan_id === id);
    assert.ok(again, "released job is claimable again");
  });
  await check("X01 expiry vs claim vs completion stress: no deadlock, no lost/duplicated outcome, no leased job on a terminal scan", async () => {
    const who = await signIn("stress-x");
    const ids = [];
    for (let i = 0; i < 12; i++) { const id = await create(who, "https://example.org/stress" + i); await age(id, "2 hours"); ids.push(id); }
    const errors = [];
    const done = new Set();
    const loop = async fn => { for (let i = 0; i < 25; i++) { try { await fn(); } catch (e) { errors.push(e.code ?? String(e)); } } };
    await Promise.all([
      loop(() => worker.query("SELECT public.app_expire_stale_scans_batch(3600, 5)")),
      loop(() => worker.query("SELECT public.app_expire_stale_scans_batch(3600, 5)")),
      loop(() => tenant(who, c => c.query("SELECT public.app_expire_stale_scans(3600)"))),
      loop(async () => {
        const rows = (await worker.query("SELECT * FROM public.app_claim_scan_jobs(3,120)")).rows;
        for (const r of rows) {
          const ok = (await worker.query("SELECT public.app_complete_scan_job($1,$2,'complete','suspicious',50,70,null,null,5,$3::jsonb,'[]'::jsonb) AS ok",
            [r.o_scan_id, r.o_lease_token, JSON.stringify([{ vendor_name: "mock", verdict: "suspicious", raw_response: {}, response_time_ms: 1 }])])).rows[0].ok;
          if (ok) done.add(r.o_scan_id);
        }
      }),
    ]);
    assert.deepEqual(errors, [], "no deadlock (40P01) or other error: " + errors.join(","));
    const bad = await owner.query(`SELECT count(*)::int AS n FROM public.scan_job_outbox j JOIN public.scans s ON s.id=j.scan_id
      WHERE j.scan_id = ANY($1) AND ((j.state='leased' AND s.status IN ('complete','failed')) OR (j.state='done' AND s.status IN ('pending','processing')))`, [ids]);
    assert.equal(bad.rows[0].n, 0);
    const st = (await owner.query("SELECT status, verdict FROM public.scans WHERE id = ANY($1)", [ids])).rows;
    assert.ok(st.every(r => r.status === "failed" ? r.verdict === "unknown" : r.status === "complete"), "every scan is completed by a lease or failed as unknown; never safe");
    assert.equal(st.filter(r => r.status === "complete").length, done.size, "completed count equals successful lease-bound completions");
  });
  console.log("\n=== Migration 011 (real PostgreSQL): " + passed + " passed, " + failed + " failed ===");
  if (failed) process.exitCode = 1;
} finally {
  await Promise.all([app.end(), worker.end(), owner.end().catch(() => {})]);
}
