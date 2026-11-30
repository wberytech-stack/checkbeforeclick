// Offline worker throughput / concurrency / budget / expiry controls. Provider is an in-memory mock:
// no Azure, database, network or paid provider call is possible.
import assert from "node:assert/strict";
import { runAzureScanWorkerBatch, type ScanCompletion, type WorkerQuery } from "../../src/server/workers/azureScanWorker.ts";
import { FALLBACK_CONFIG } from "../../src/server/workers/azureWorkerRuntime.ts";
import { DEFAULT_WORKER_CONFIG, parseWorkerConfig, WorkerConfigError } from "../../src/server/workers/azureWorkerConfig.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const jobRow = (n: number) => ({
  o_scan_id: id(n), o_lease_token: id(1000 + n), o_input_type: "url", o_raw_input: "https://example.org/" + n,
  o_attempt_count: 1, o_leased_until: new Date(Date.now() + 120000),
});
const ok: ScanCompletion = { status: "complete", verdict: "suspicious", riskScore: 50, confidenceScore: 70,
  explanation: null, recommendedAction: null, durationMs: 5, vendorResults: [{ vendor_name: "mock", verdict: "suspicious" }], evidenceItems: [] };

function db(opts: { jobs?: number; budgetOk?: boolean[]; budgetThrows?: boolean; expireThrows?: boolean; expired?: number } = {}) {
  const calls: string[] = []; const params: Record<string, unknown[][]> = {};
  let budgetCall = 0;
  const q: WorkerQuery = { query: async (sql, p) => {
    const key = /app_\w+/.exec(sql)?.[0] ?? "other"; calls.push(key); (params[key] ??= []).push(p);
    if (key === "app_expire_stale_scans_batch") { if (opts.expireThrows) throw new Error("secret"); return { rows: [{ n: opts.expired ?? 0 }] }; }
    if (key === "app_claim_scan_jobs") return { rows: Array.from({ length: opts.jobs ?? 3 }, (_, i) => jobRow(i + 1)) };
    if (key === "app_provider_budget_reserve") { if (opts.budgetThrows) throw new Error("secret"); return { rows: [{ ok: (opts.budgetOk ?? [])[budgetCall++] ?? true }] }; }
    return { rows: [{ ok: true }] };
  } };
  return { q, calls, params };
}
const budget = { provider: "webrisk", dailyCap: 10, monthlyCap: 100 };
let passed = 0;
async function check(name: string, fn: () => Promise<void>) {
  try { await fn(); passed++; console.log("PASS " + name); } catch (e) { console.error("FAIL " + name + ": " + String(e)); process.exitCode = 1; }
}

await check("K01 concurrency is bounded: never more than N provider calls in flight", async () => {
  for (const n of [1, 2, 3]) {
    const d = db({ jobs: 6 }); let inflight = 0, peak = 0;
    const s = await runAzureScanWorkerBatch(d.q, async () => {
      inflight++; peak = Math.max(peak, inflight); await new Promise(r => setTimeout(r, 15)); inflight--; return ok;
    }, { batchSize: 6, concurrency: n, maxWorkMs: 20000, leaseSeconds: 120 });
    assert.equal(peak, n); assert.equal(s.completed, 6);
  }
});
await check("K02 invalid concurrency / expiry / budget options fail before any database call", async () => {
  for (const o of [{ concurrency: 0 }, { concurrency: 5, batchSize: 10 }, { concurrency: 2, batchSize: 1 }, { expireAfterSeconds: 10 },
    { budget: { provider: "Bad Name", dailyCap: 1, monthlyCap: 1 } }, { budget: { provider: "webrisk", dailyCap: -1, monthlyCap: 1 } }]) {
    const d = db(); await assert.rejects(() => runAzureScanWorkerBatch(d.q, async () => ok, o as never)); assert.equal(d.calls.length, 0);
  }
});
await check("K03 budget reserves exactly one unit per job BEFORE the provider; caps come from config", async () => {
  const d = db({ jobs: 2 }); const order: string[] = [];
  const q: WorkerQuery = { query: async (s, p) => { order.push(/app_\w+/.exec(s)?.[0] ?? ""); return d.q.query(s, p); } };
  await runAzureScanWorkerBatch(q, async () => { order.push("provider"); return ok; }, { batchSize: 2, budget });
  assert.deepEqual(order.filter(x => x !== "app_complete_scan_job"),
    ["app_claim_scan_jobs", "app_provider_budget_reserve", "provider", "app_provider_budget_reserve", "provider"]);
  assert.deepEqual(d.params.app_provider_budget_reserve[0], ["webrisk", 10, 100]);
});
await check("K04 budget denial: NO provider call, job released (attempt refunded), nothing completed, remaining jobs released unreserved", async () => {
  const d = db({ jobs: 3, budgetOk: [true, false] }); let provider = 0; const events: string[] = [];
  const s = await runAzureScanWorkerBatch(d.q, async () => { provider++; return ok; }, { batchSize: 3, budget, onEvent: e => events.push(e) });
  assert.equal(provider, 1); assert.equal(s.completed, 1); assert.equal(s.budgetDenied, 2);
  assert.equal(d.calls.filter(c => c === "app_provider_budget_reserve").length, 2, "no further reservations once denied");
  assert.equal(d.calls.filter(c => c === "app_release_scan_job").length, 2);
  assert.equal(events.filter(e => e === "budget_denied").length, 2); assert.equal(s.failed, 0);
});
await check("K05 budget storage failure fails closed (no provider call) and releases the job", async () => {
  const d = db({ jobs: 1, budgetThrows: true }); let provider = 0;
  const s = await runAzureScanWorkerBatch(d.q, async () => { provider++; return ok; }, { budget });
  assert.equal(provider, 0); assert.equal(s.budgetDenied, 1); assert.ok(d.calls.includes("app_release_scan_job"));
});
await check("K06 zero cap blocks all provider use", async () => {
  const d = db({ jobs: 1, budgetOk: [false] }); let provider = 0;
  await runAzureScanWorkerBatch(d.q, async () => { provider++; return ok; }, { budget: { ...budget, dailyCap: 0 } });
  assert.equal(provider, 0);
});
await check("K07 stale-expiry runs BEFORE claim; failure is non-fatal and does not block claiming", async () => {
  const d = db({ jobs: 1, expired: 4 }); const s = await runAzureScanWorkerBatch(d.q, async () => ok, { expireAfterSeconds: 3600 });
  assert.deepEqual(d.calls.slice(0, 2), ["app_expire_stale_scans_batch", "app_claim_scan_jobs"]); assert.equal(s.expired, 4);
  assert.deepEqual(d.params.app_expire_stale_scans_batch[0], [3600]);
  const e = db({ jobs: 1, expireThrows: true }); const s2 = await runAzureScanWorkerBatch(e.q, async () => ok, { expireAfterSeconds: 3600 });
  assert.equal(s2.completed, 1);
});
await check("K08 without budget/expiry options behaviour is unchanged (no extra queries)", async () => {
  const d = db({ jobs: 1 }); await runAzureScanWorkerBatch(d.q, async () => ok);
  assert.deepEqual(d.calls, ["app_claim_scan_jobs", "app_complete_scan_job"]);
});
await check("K09 a provider failure in one concurrent job does not affect the others", async () => {
  const d = db({ jobs: 4 }); let n = 0;
  const s = await runAzureScanWorkerBatch(d.q, async () => { if (++n === 2) throw new Error("provider secret"); return ok; }, { batchSize: 4, concurrency: 2 });
  assert.equal(s.completed, 3); assert.equal(s.failed, 1);
});
await check("K10 config defaults reproduce the reviewed behaviour and do not raise paid consumption", async () => {
  const c = parseWorkerConfig({}); assert.deepEqual(c, DEFAULT_WORKER_CONFIG); assert.deepEqual(FALLBACK_CONFIG, DEFAULT_WORKER_CONFIG);
  assert.equal(c.batchSize, 1); assert.equal(c.concurrency, 1);
  assert.ok(c.budget.dailyCap <= (24 * 60 / 5) * c.batchSize + 12, "daily cap must not exceed the shipped cadence's capacity");
});
await check("K11 config parsing is strict and fail-closed", async () => {
  for (const env of [{ CBC_WORKER_BATCH_SIZE: "0" }, { CBC_WORKER_BATCH_SIZE: "11" }, { CBC_WORKER_BATCH_SIZE: "2x" }, { CBC_WORKER_BATCH_SIZE: "-1" },
    { CBC_WORKER_CONCURRENCY: "2" }, { CBC_WORKER_BATCH_SIZE: "4", CBC_WORKER_CONCURRENCY: "5" },
    { CBC_WORKER_PROVIDER_DAILY_CAP: "6000", CBC_WORKER_PROVIDER_MONTHLY_CAP: "5000" }, { CBC_WORKER_PROVIDER_DAILY_CAP: "1e3" },
    { CBC_WORKER_MAX_WORK_MS: "120000" }, { CBC_WORKER_LEASE_SECONDS: "10" },
    { CBC_WORKER_BATCH_SIZE: "4" } /* 4 sequential x 60 s cannot fit a 120 s lease */]) {
    assert.throws(() => parseWorkerConfig(env), WorkerConfigError);
  }
  const c = parseWorkerConfig({ CBC_WORKER_BATCH_SIZE: "4", CBC_WORKER_CONCURRENCY: "2", CBC_WORKER_MAX_WORK_MS: "20000", CBC_WORKER_PROVIDER_DAILY_CAP: "50" });
  assert.equal(c.batchSize, 4); assert.equal(c.concurrency, 2); assert.equal(c.budget.dailyCap, 50);
});
console.log(`\n=== Azure worker controls offline: ${passed} passed ===`);
if (passed !== 11) process.exitCode = 1;
