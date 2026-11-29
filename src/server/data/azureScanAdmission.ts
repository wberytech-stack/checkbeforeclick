/**
 * Tenant-level scan admission control (abuse and cost protection).
 *
 * Runs inside the same tenant-scoped transaction as scan creation, so all counts
 * are RLS-filtered and the organization id comes from the database-derived session,
 * never from the browser. A transaction-scoped advisory lock serializes admission per
 * organization so concurrent requests cannot all pass the check and exceed a limit.
 * No schema change is needed (no migration): only existing columns are read.
 *
 * Limits are deliberately conservative defaults for the first customer release and are
 * constants so they are reviewed in code. A stale pending scan (worker outage) stops
 * counting as "active" after ACTIVE_WINDOW_MINUTES so a tenant is never locked out forever.
 */
import "server-only";

export const ADMISSION_LIMITS = {
  /** pending/processing scans created in the active window, per organization */
  activePerOrganization: 10,
  /** scans created by one user in the last minute */
  perUserPerMinute: 10,
  /** scans created by an organization in the last hour */
  perOrganizationPerHour: 120,
  activeWindowMinutes: 15,
} as const;

export const ADMISSION_LOCK_SQL =
  "SELECT pg_advisory_xact_lock(hashtextextended('cbc:scan-admission:' || $1::text, 0))";

// $1 organization id, $2 user id (both from the DB-derived session). Marker: scan_admission_counts.
export const ADMISSION_COUNT_SQL = `/* scan_admission_counts */
SELECT
  count(*) FILTER (WHERE status IN ('pending', 'processing')
                   AND created_at > now() - make_interval(mins => ${ADMISSION_LIMITS.activeWindowMinutes})) AS active,
  count(*) FILTER (WHERE user_id = $2::uuid AND created_at > now() - interval '1 minute') AS user_minute,
  count(*) FILTER (WHERE created_at > now() - interval '1 hour') AS org_hour
FROM public.scans
WHERE organization_id = $1::uuid
  AND input_type = 'url'
  AND created_at > now() - interval '1 hour'`;

export type AdmissionDecision = { admit: true } | { admit: false; retryAfterSeconds: number };

function count(value: unknown): number {
  const n = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Invalid admission count");
  return n;
}

/** Throws on malformed database output so the route fails closed (503). */
export function decideAdmission(row: unknown): AdmissionDecision {
  if (!row || typeof row !== "object") throw new Error("Invalid admission result");
  const r = row as Record<string, unknown>;
  const active = count(r.active), userMinute = count(r.user_minute), orgHour = count(r.org_hour);
  if (userMinute >= ADMISSION_LIMITS.perUserPerMinute) return { admit: false, retryAfterSeconds: 60 };
  if (active >= ADMISSION_LIMITS.activePerOrganization) return { admit: false, retryAfterSeconds: 30 };
  if (orgHour >= ADMISSION_LIMITS.perOrganizationPerHour) return { admit: false, retryAfterSeconds: 300 };
  return { admit: true };
}
