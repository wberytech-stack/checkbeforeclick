/**
 * Tenant-level scan admission control (abuse and cost protection).
 *
 * Runs inside the same tenant-scoped transaction as scan creation, so all counts
 * are RLS-filtered and the organization id comes from the database-derived session,
 * never from the browser. A transaction-scoped advisory lock serializes admission per
 * organization so concurrent requests cannot all pass the check and exceed a limit.
 * Migration 011 supplies app_expire_stale_scans, run under the same lock BEFORE counting.
 *
 * The outstanding-scan cap is AGE-INDEPENDENT: a pending/processing scan holds a slot until the
 * worker completes it or it is expired (SCAN_EXPIRY_SECONDS, explicit "unknown" failure, never "safe").
 * The rate windows (per user per minute, per organization per hour) are separate and time-based.
 * Limits are deliberately conservative defaults and are constants so they are reviewed in code.
 */
import "server-only";

export const ADMISSION_LIMITS = {
  /** pending/processing scans created in the last hour, per organization (queue-depth cap) */
  activePerOrganization: 10,
  /** scans created by one user in the last minute */
  perUserPerMinute: 10,
  /**
   * scans created by an organization in the last hour. Sized against worker drain capacity, not
   * against customer demand: with the shipped worker (batchSize 1, one run per cron tick) the
   * whole platform drains only 60 / cron-minutes scans per hour. Raising this without raising
   * worker throughput only lengthens every tenant's queue.
   */
  perOrganizationPerHour: 60,
} as const;

/** Window for the per-organization hourly rate limit. */
export const ADMISSION_WINDOW_SECONDS = 3600;
/** An outstanding scan older than this (and not under a live worker lease) is failed as "unknown"
 * by app_expire_stale_scans, freeing its slot. Stale-job recovery, not a counting window. */
export const SCAN_EXPIRY_SECONDS = 3600;
export const EXPIRE_STALE_SQL = "SELECT public.app_expire_stale_scans($1::integer) AS expired";
export const USER_WINDOW_SECONDS = 60;
/** Active-cap 429s clear when the worker completes scans, not on a timer: hint at one worker cadence. */
export const QUEUE_RETRY_HINT_SECONDS = 300;

export const ADMISSION_LOCK_SQL =
  "SELECT pg_advisory_xact_lock(hashtextextended('cbc:scan-admission:' || $1::text, 0))";

// $1 organization id, $2 user id (both from the DB-derived session). Marker: scan_admission_counts.
export const ADMISSION_COUNT_SQL = `/* scan_admission_counts */
WITH outstanding AS (
  SELECT count(*) AS active,
         extract(epoch FROM now() - min(created_at))::float8 AS active_oldest_age
  FROM public.scans
  WHERE organization_id = $1::uuid AND status IN ('pending', 'processing')
), recent AS (
  SELECT
    count(*) FILTER (WHERE user_id = $2::uuid AND created_at > now() - interval '1 minute') AS user_minute,
    count(*) AS org_hour,
    extract(epoch FROM now() - min(created_at) FILTER (WHERE user_id = $2::uuid AND created_at > now() - interval '1 minute'))::float8 AS user_oldest_age,
    extract(epoch FROM now() - min(created_at))::float8 AS org_oldest_age
  FROM public.scans
  WHERE organization_id = $1::uuid AND input_type = 'url' AND created_at > now() - interval '1 hour'
)
SELECT o.active, o.active_oldest_age, r.user_minute, r.org_hour, r.user_oldest_age, r.org_oldest_age
FROM outstanding o CROSS JOIN recent r`;

export type AdmissionDecision = { admit: true } | { admit: false; retryAfterSeconds: number };

function count(value: unknown): number {
  // PostgreSQL COUNT (int8) is returned as canonical decimal text by pg. Do not
  // coerce blanks, padded values or JavaScript numeric notation into an allowance.
  const n = typeof value === "number" ? value
    : typeof value === "string" && /^(?:0|[1-9][0-9]*)$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Invalid admission count");
  return n;
}

/** Seconds until the oldest counted row leaves its window; null when no row is counted. */
function age(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < 0) throw new Error("Invalid admission age");
  return n;
}

function untilExpiry(window: number, oldestAge: number | null): number {
  // Round up; never advise 0 (an immediate retry that is rejected again) or more than the window.
  const remaining = oldestAge === null ? window : window - oldestAge;
  return Math.min(window, Math.max(1, Math.ceil(remaining)));
}

/** Throws on malformed database output so the route fails closed (503). When several limits are
 * exceeded, Retry-After is the LONGEST wait, so honouring it cannot yield another immediate 429. */
export function decideAdmission(row: unknown): AdmissionDecision {
  if (!row || typeof row !== "object") throw new Error("Invalid admission result");
  const r = row as Record<string, unknown>;
  const active = count(r.active), userMinute = count(r.user_minute), orgHour = count(r.org_hour);
  const userOldest = age(r.user_oldest_age), orgOldest = age(r.org_oldest_age), activeOldest = age(r.active_oldest_age);
  const waits: number[] = [];
  if (userMinute >= ADMISSION_LIMITS.perUserPerMinute) waits.push(untilExpiry(USER_WINDOW_SECONDS, userOldest));
  // The queue usually drains sooner than expiry, so the hint caps the wait; but never advise a retry
  // later than the moment the oldest outstanding scan is force-expired and frees its slot.
  if (active >= ADMISSION_LIMITS.activePerOrganization)
    waits.push(Math.min(QUEUE_RETRY_HINT_SECONDS, untilExpiry(SCAN_EXPIRY_SECONDS, activeOldest)));
  if (orgHour >= ADMISSION_LIMITS.perOrganizationPerHour) waits.push(untilExpiry(ADMISSION_WINDOW_SECONDS, orgOldest));
  return waits.length ? { admit: false, retryAfterSeconds: Math.max(...waits) } : { admit: true };
}
