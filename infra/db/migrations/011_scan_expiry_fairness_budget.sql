-- Gate 008B / 011: age-independent outstanding-scan recovery, tenant-fair claiming and a
-- platform-wide provider budget. DRAFT ONLY: validate on a disposable cluster; founder approval
-- is required before applying to any persistent database. Requires migrations 001-010.
-- Run as the schema owner, not cbc_app or cbc_worker.
-- Operator note: CREATE INDEX below briefly blocks writes to public.scans; apply during a quiet period (clean-start staging: no traffic).
BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'cbc_worker' AND NOT rolsuper AND NOT rolcreatedb
      AND NOT rolcreaterole AND NOT rolbypassrls AND NOT rolinherit
  ) OR pg_catalog.pg_has_role('cbc_app', 'cbc_worker', 'MEMBER') THEN
    RAISE EXCEPTION '011: isolated least-privilege cbc_worker required';
  END IF;
END;
$guard$;

-- Outstanding-scan lookups (admission count, expiry) are per organization and oldest-first.
CREATE INDEX scans_outstanding_org_idx
  ON public.scans (organization_id, created_at, id)
  WHERE status IN ('pending', 'processing');

-- ---------------------------------------------------------------------------
-- Stale-scan expiry. A scan that has been outstanding longer than p_max_age_seconds and is not
-- under an unexpired worker lease is failed with an explicit, non-safe verdict ("unknown") and
-- its outbox row is closed. Never fabricates evidence and never classifies a URL as safe.
-- The internal helper takes an organization (NULL = platform-wide) and is NOT executable by
-- any application role; only the two wrappers below are granted, and the tenant wrapper derives
-- the organization from the database-derived session context, never from an argument.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.app_expire_stale_scans_internal(
  p_org uuid, p_max_age_seconds integer, p_limit integer
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  v_count integer;
BEGIN
  IF p_max_age_seconds IS NULL OR p_max_age_seconds NOT BETWEEN 300 AND 86400
     OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'invalid expiry request' USING ERRCODE = '22023';
  END IF;
  -- Lock order is job -> scan everywhere (claim, completion, this function), so expiry cannot deadlock
  -- with a concurrent completion. Eligibility is evaluated on the LOCKED job row (READ COMMITTED re-checks
  -- the locked table's own quals), so a job claimed a moment earlier is skipped rather than failed.
  WITH stale_jobs AS (
    SELECT j.scan_id, j.organization_id
      FROM public.scan_job_outbox j
      JOIN public.scans s ON s.id = j.scan_id AND s.organization_id = j.organization_id
     WHERE j.state <> 'done'
       AND (j.state <> 'leased' OR j.leased_until <= pg_catalog.clock_timestamp())
       AND s.status IN ('pending', 'processing')
       AND (p_org IS NULL OR j.organization_id = p_org)
       AND s.created_at <= pg_catalog.clock_timestamp() - pg_catalog.make_interval(secs => p_max_age_seconds)
     ORDER BY s.created_at, s.id
     FOR UPDATE OF j SKIP LOCKED
     LIMIT p_limit
  ), failed AS (
    UPDATE public.scans s
       SET status = 'failed', verdict = 'unknown',
           risk_score = NULL, confidence_score = NULL,
           ai_explanation = 'This check did not finish in time and was closed.',
           recommended_action = 'Do not assume this URL is safe. Try again later or verify independently.',
           completed_at = pg_catalog.clock_timestamp()
      FROM stale_jobs x
     WHERE s.id = x.scan_id AND s.organization_id = x.organization_id
       AND s.status IN ('pending', 'processing')
    RETURNING s.id
  ), closed AS (
    UPDATE public.scan_job_outbox j
       SET state = 'done', lease_token = NULL, leased_until = NULL,
           completed_at = pg_catalog.clock_timestamp(),
           updated_at = pg_catalog.clock_timestamp()
      FROM failed f
     WHERE j.scan_id = f.id AND j.state <> 'done'
    RETURNING 1
  )
  SELECT (SELECT pg_catalog.count(*) FROM failed)::integer INTO v_count;
  RETURN v_count;
END;
$function$;

CREATE FUNCTION public.app_expire_stale_scans(p_max_age_seconds integer DEFAULT 3600)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  v_user uuid := public.app_current_user_id();
  v_org uuid := public.app_current_org_id();
BEGIN
  IF v_user IS NULL OR v_org IS NULL THEN
    RAISE EXCEPTION 'app_expire_stale_scans: missing session context' USING ERRCODE = '28000';
  END IF;
  -- Same roles that may create scans; viewers cannot fail anyone's queued work. The tenant path never accepts an
  -- age below one hour, so a caller cannot shorten the recovery window.
  IF NOT EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = v_user AND m.organization_id = v_org AND m.role <> 'viewer') THEN
    RAISE EXCEPTION 'app_expire_stale_scans: caller may not expire scans for this organization' USING ERRCODE = '42501';
  END IF;
  IF p_max_age_seconds IS NULL OR p_max_age_seconds < 3600 THEN
    RAISE EXCEPTION 'invalid expiry request' USING ERRCODE = '22023';
  END IF;
  RETURN public.app_expire_stale_scans_internal(v_org, p_max_age_seconds, 50);
END;
$function$;

CREATE FUNCTION public.app_expire_stale_scans_batch(p_max_age_seconds integer DEFAULT 3600, p_limit integer DEFAULT 50)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  RETURN public.app_expire_stale_scans_internal(NULL, p_max_age_seconds, p_limit);
END;
$function$;

-- ---------------------------------------------------------------------------
-- Tenant-fair claiming. Replaces the global FIFO: each organization's oldest eligible job is
-- ranked 1, its next 2, and so on; jobs are claimed by (rank, age), so one tenant's backlog
-- cannot starve another tenant. Eligibility is repeated on the locked row because the ranking
-- subquery reads a snapshot (READ COMMITTED re-evaluates the locked table's own quals).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.app_claim_scan_jobs(p_limit integer DEFAULT 1, p_lease_seconds integer DEFAULT 120)
RETURNS TABLE (
  o_scan_id uuid, o_organization_id uuid, o_input_type text, o_raw_input text,
  o_lease_token uuid, o_attempt_count integer, o_leased_until timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 OR
     p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 600 THEN
    RAISE EXCEPTION 'invalid worker lease request' USING ERRCODE = '22023';
  END IF;
  WITH exhausted AS (
    SELECT j.scan_id, j.organization_id
      FROM public.scan_job_outbox j
      JOIN public.scans s ON s.id = j.scan_id AND s.organization_id = j.organization_id
     WHERE j.state = 'leased' AND j.attempt_count = 8
       AND j.leased_until <= pg_catalog.clock_timestamp()
       AND s.status = 'pending'
     ORDER BY j.leased_until, j.scan_id
     FOR UPDATE OF j SKIP LOCKED
     LIMIT 10
  ), failed_scans AS (
    UPDATE public.scans s
       SET status = 'failed', verdict = 'unknown',
           risk_score = NULL, confidence_score = NULL,
           ai_explanation = 'The reputation check could not finish after repeated attempts.',
           recommended_action = 'Do not assume this URL is safe. Try again later or verify independently.',
           completed_at = pg_catalog.clock_timestamp()
      FROM exhausted e
     WHERE s.id = e.scan_id AND s.organization_id = e.organization_id
       AND s.status = 'pending'
    RETURNING s.id
  )
  UPDATE public.scan_job_outbox j
     SET state = 'done', lease_token = NULL, leased_until = NULL,
         completed_at = pg_catalog.clock_timestamp(),
         updated_at = pg_catalog.clock_timestamp()
    FROM failed_scans f
   WHERE j.scan_id = f.id;

  RETURN QUERY
  WITH ranked AS (
    SELECT j.scan_id, j.created_at,
           pg_catalog.row_number() OVER (
             PARTITION BY j.organization_id ORDER BY j.created_at, j.scan_id) AS rn
      FROM public.scan_job_outbox j
      JOIN public.scans s ON s.id = j.scan_id AND s.organization_id = j.organization_id
     WHERE (j.state = 'ready' OR
           (j.state = 'leased' AND j.leased_until <= pg_catalog.clock_timestamp()))
       AND j.attempt_count < 8 AND s.status = 'pending'
  ), candidates AS (
    SELECT j.scan_id
      FROM public.scan_job_outbox j
      JOIN ranked r ON r.scan_id = j.scan_id
     WHERE (j.state = 'ready' OR
           (j.state = 'leased' AND j.leased_until <= pg_catalog.clock_timestamp()))
       AND j.attempt_count < 8
     ORDER BY r.rn, r.created_at, j.scan_id
     FOR UPDATE OF j SKIP LOCKED
     LIMIT p_limit
  ), claimed AS (
    UPDATE public.scan_job_outbox j
       SET state = 'leased', lease_token = pg_catalog.gen_random_uuid(),
           leased_until = pg_catalog.clock_timestamp() +
             pg_catalog.make_interval(secs => p_lease_seconds),
           attempt_count = j.attempt_count + 1,
           updated_at = pg_catalog.clock_timestamp()
      FROM candidates c WHERE j.scan_id = c.scan_id
    RETURNING j.scan_id, j.organization_id, j.lease_token, j.attempt_count, j.leased_until
  )
  SELECT c.scan_id, c.organization_id, s.input_type, s.raw_input,
         c.lease_token, c.attempt_count, c.leased_until
  FROM claimed c
  JOIN public.scans s ON s.id = c.scan_id AND s.organization_id = c.organization_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Platform-wide provider budget. Counts reservations (not successes): a failed call still
-- consumed quota, so the accounting is conservative. Platform-level data, no tenant content.
-- Caps arrive from worker configuration but are clamped by hard ceilings here.
-- ---------------------------------------------------------------------------
CREATE TABLE public.provider_budget_usage (
  provider     text        NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_]{1,31}$'),
  period_kind  text        NOT NULL CHECK (period_kind IN ('day', 'month')),
  period_start date        NOT NULL,
  units        integer     NOT NULL CHECK (units >= 0),
  updated_at   timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  PRIMARY KEY (provider, period_kind, period_start)
);
ALTER TABLE public.provider_budget_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.provider_budget_usage FROM PUBLIC, cbc_app, cbc_worker;

CREATE FUNCTION public.app_provider_budget_reserve(
  p_provider text, p_units integer, p_daily_cap integer, p_monthly_cap integer
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  v_day date := (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_month date := pg_catalog.date_trunc('month', pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_day_used integer;
  v_month_used integer;
BEGIN
  IF p_provider IS NULL OR p_provider !~ '^[a-z][a-z0-9_]{1,31}$'
     OR p_units IS NULL OR p_units NOT BETWEEN 1 AND 100
     OR p_daily_cap IS NULL OR p_daily_cap NOT BETWEEN 0 AND 100000
     OR p_monthly_cap IS NULL OR p_monthly_cap NOT BETWEEN 0 AND 1000000 THEN
    RAISE EXCEPTION 'invalid provider budget request' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('cbc:provider-budget:' || p_provider, 0));
  SELECT u.units INTO v_day_used FROM public.provider_budget_usage u
   WHERE u.provider = p_provider AND u.period_kind = 'day' AND u.period_start = v_day;
  SELECT u.units INTO v_month_used FROM public.provider_budget_usage u
   WHERE u.provider = p_provider AND u.period_kind = 'month' AND u.period_start = v_month;
  v_day_used := COALESCE(v_day_used, 0);
  v_month_used := COALESCE(v_month_used, 0);
  IF v_day_used + p_units > p_daily_cap OR v_month_used + p_units > p_monthly_cap THEN
    RETURN false;
  END IF;
  INSERT INTO public.provider_budget_usage (provider, period_kind, period_start, units)
  VALUES (p_provider, 'day', v_day, p_units), (p_provider, 'month', v_month, p_units)
  ON CONFLICT (provider, period_kind, period_start)
  DO UPDATE SET units = public.provider_budget_usage.units + EXCLUDED.units,
                updated_at = pg_catalog.clock_timestamp();
  RETURN true;
END;
$function$;

-- Lease-bound release: when the platform budget denies a call, the job returns to 'ready' and the
-- claim's attempt is refunded, so a budget outage can never burn the eight-attempt retry allowance.
CREATE FUNCTION public.app_release_scan_job(p_scan_id uuid, p_lease_token uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  v_rows integer;
BEGIN
  IF p_scan_id IS NULL OR p_lease_token IS NULL THEN RETURN false; END IF;
  UPDATE public.scan_job_outbox j
     SET state = 'ready', lease_token = NULL, leased_until = NULL,
         attempt_count = GREATEST(j.attempt_count - 1, 0),
         updated_at = pg_catalog.clock_timestamp()
   WHERE j.scan_id = p_scan_id AND j.lease_token = p_lease_token
     AND j.state = 'leased' AND j.leased_until > pg_catalog.clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.app_release_scan_job(uuid, uuid) FROM PUBLIC, cbc_app;
GRANT EXECUTE ON FUNCTION public.app_release_scan_job(uuid, uuid) TO cbc_worker;
REVOKE ALL ON FUNCTION public.app_expire_stale_scans_internal(uuid, integer, integer) FROM PUBLIC, cbc_app, cbc_worker;
REVOKE ALL ON FUNCTION public.app_expire_stale_scans(integer) FROM PUBLIC, cbc_worker;
REVOKE ALL ON FUNCTION public.app_expire_stale_scans_batch(integer, integer) FROM PUBLIC, cbc_app;
REVOKE ALL ON FUNCTION public.app_provider_budget_reserve(text, integer, integer, integer) FROM PUBLIC, cbc_app;
GRANT EXECUTE ON FUNCTION public.app_expire_stale_scans(integer) TO cbc_app;
GRANT EXECUTE ON FUNCTION public.app_expire_stale_scans_batch(integer, integer) TO cbc_worker;
GRANT EXECUTE ON FUNCTION public.app_provider_budget_reserve(text, integer, integer, integer) TO cbc_worker;

COMMIT;
