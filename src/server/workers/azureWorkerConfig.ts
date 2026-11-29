// Worker throughput, concurrency and provider-budget configuration. Parsed once from the
// environment; any malformed or out-of-range value throws (fail closed), never silently clamps.
// Defaults reproduce the currently reviewed behaviour (batch 1, sequential) and cap provider use
// at a level that does NOT exceed what the shipped cadence could already consume.
export type WorkerConfig = {
  batchSize: number;
  concurrency: number;
  leaseSeconds: number;
  maxWorkMs: number;
  expireAfterSeconds: number;
  budget: { provider: string; dailyCap: number; monthlyCap: number };
};

export const DEFAULT_WORKER_CONFIG: WorkerConfig = {
  batchSize: 1,
  concurrency: 1,
  leaseSeconds: 120,
  maxWorkMs: 60000,
  expireAfterSeconds: 3600,
  // One unit per scan. */5 cron with batch 1 can issue at most 288 calls/day; 300/day and 5,000/month are
  // therefore NOT an increase in paid consumption. Raising them is a founder budget decision.
  budget: { provider: "webrisk", dailyCap: 300, monthlyCap: 5000 },
};

export class WorkerConfigError extends Error {
  constructor() { super("Invalid worker configuration"); this.name = "WorkerConfigError"; }
}

function int(raw: string | undefined, fallback: number, low: number, high: number): number {
  if (raw === undefined || raw === "") return fallback;
  if (!/^[0-9]{1,9}$/.test(raw)) throw new WorkerConfigError();
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < low || n > high) throw new WorkerConfigError();
  return n;
}

export function parseWorkerConfig(env: Record<string, string | undefined>): WorkerConfig {
  const d = DEFAULT_WORKER_CONFIG;
  const batchSize = int(env.CBC_WORKER_BATCH_SIZE, d.batchSize, 1, 10);
  const concurrency = int(env.CBC_WORKER_CONCURRENCY, d.concurrency, 1, 4);
  const leaseSeconds = int(env.CBC_WORKER_LEASE_SECONDS, d.leaseSeconds, 30, 600);
  const maxWorkMs = int(env.CBC_WORKER_MAX_WORK_MS, d.maxWorkMs, 1000, 600000);
  const expireAfterSeconds = int(env.CBC_WORKER_EXPIRE_AFTER_SECONDS, d.expireAfterSeconds, 300, 86400);
  const dailyCap = int(env.CBC_WORKER_PROVIDER_DAILY_CAP, d.budget.dailyCap, 0, 100000);
  const monthlyCap = int(env.CBC_WORKER_PROVIDER_MONTHLY_CAP, d.budget.monthlyCap, 0, 1000000);
  if (concurrency > batchSize || maxWorkMs > leaseSeconds * 1000 - 5000 || dailyCap > monthlyCap) throw new WorkerConfigError();
  // A sequential tail must still fit inside the lease: ceil(batch / concurrency) rounds of up to maxWorkMs.
  if (Math.ceil(batchSize / concurrency) * maxWorkMs > leaseSeconds * 1000 - 5000) throw new WorkerConfigError();
  return { batchSize, concurrency, leaseSeconds, maxWorkMs, expireAfterSeconds, budget: { provider: d.budget.provider, dailyCap, monthlyCap } };
}
