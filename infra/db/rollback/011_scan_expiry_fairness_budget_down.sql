-- Rollback for migration 011 (DRAFT, validated on the disposable cluster only). Run as the schema owner.
-- Restores the migration-008 global-FIFO claim function and removes everything 011 added. Safe with
-- 008-010 application code. Data effect: provider_budget_usage rows are discarded (budget history is not
-- needed for correctness); scans already failed by expiry stay failed (terminal rows are immutable).
-- Deploy the previous (pre-011) web and worker images BEFORE running this if they were rolled back too,
-- and never while a worker run is in flight (stop the job schedule first).
BEGIN;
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
  -- An exhausted, expired lease must not leave a customer-facing scan
  -- "pending" forever. Reconcile at most ten abandoned jobs per invocation,
  -- even when there is no new work to claim. The worker role cannot directly
  -- mutate either table; this remains inside the restricted definer function.
  -- Never classify a provider failure as safe or fabricate threat evidence.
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
  WITH candidates AS (
    SELECT j.scan_id
    FROM public.scan_job_outbox j
    JOIN public.scans s ON s.id = j.scan_id AND s.organization_id = j.organization_id
    WHERE (j.state = 'ready' OR
          (j.state = 'leased' AND j.leased_until <= pg_catalog.clock_timestamp()))
      AND j.attempt_count < 8 AND s.status = 'pending'
    ORDER BY j.created_at, j.scan_id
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

DROP FUNCTION public.app_release_scan_job(uuid, uuid);
DROP FUNCTION public.app_provider_budget_reserve(text, integer, integer, integer);
DROP FUNCTION public.app_expire_stale_scans_batch(integer, integer);
DROP FUNCTION public.app_expire_stale_scans(integer);
DROP FUNCTION public.app_expire_stale_scans_internal(uuid, integer, integer);
DROP TABLE public.provider_budget_usage;
DROP INDEX public.scans_outstanding_org_idx;
COMMIT;
