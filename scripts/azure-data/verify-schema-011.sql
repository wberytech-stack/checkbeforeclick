-- READ-ONLY deployment prerequisite check for migration 011 (and the 001-010 surfaces it depends on).
-- Run by the operator against the target database BEFORE starting the web app or the worker job:
--   psql "<connection>" -v ON_ERROR_STOP=1 -f scripts/azure-data/verify-schema-011.sql
-- Exit status is non-zero (an exception is raised) if anything is missing. It changes nothing.
DO $verify$
DECLARE
  missing text[] := ARRAY[]::text[];
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.app_expire_stale_scans(integer)', 'public.app_expire_stale_scans_batch(integer,integer)',
    'public.app_expire_stale_scans_internal(uuid,integer,integer)', 'public.app_provider_budget_reserve(text,integer,integer,integer)',
    'public.app_release_scan_job(uuid,uuid)', 'public.app_claim_scan_jobs(integer,integer)',
    'public.app_complete_scan_job(uuid,uuid,text,text,integer,integer,text,text,integer,jsonb,jsonb)'
  ] LOOP
    IF to_regprocedure(fn) IS NULL THEN missing := missing || fn; END IF;
  END LOOP;
  IF to_regclass('public.provider_budget_usage') IS NULL THEN missing := missing || 'table provider_budget_usage'; END IF;
  IF to_regclass('public.scans_outstanding_org_idx') IS NULL THEN missing := missing || 'index scans_outstanding_org_idx'; END IF;
  IF cardinality(missing) = 0 THEN
    -- Grant surface: the web role may expire only its own tenant's scans; the worker role gets the batch/budget/release functions;
    -- the internal helper is executable by neither; the budget table is directly accessible by neither.
    IF NOT has_function_privilege('cbc_app', 'public.app_expire_stale_scans(integer)', 'EXECUTE') THEN missing := missing || 'cbc_app cannot execute app_expire_stale_scans'; END IF;
    IF has_function_privilege('cbc_app', 'public.app_expire_stale_scans_batch(integer,integer)', 'EXECUTE')
       OR has_function_privilege('cbc_app', 'public.app_provider_budget_reserve(text,integer,integer,integer)', 'EXECUTE')
       OR has_function_privilege('cbc_app', 'public.app_release_scan_job(uuid,uuid)', 'EXECUTE')
       OR has_function_privilege('cbc_app', 'public.app_expire_stale_scans_internal(uuid,integer,integer)', 'EXECUTE') THEN missing := missing || 'cbc_app has worker-only privileges'; END IF;
    IF NOT (has_function_privilege('cbc_worker', 'public.app_expire_stale_scans_batch(integer,integer)', 'EXECUTE')
       AND has_function_privilege('cbc_worker', 'public.app_provider_budget_reserve(text,integer,integer,integer)', 'EXECUTE')
       AND has_function_privilege('cbc_worker', 'public.app_release_scan_job(uuid,uuid)', 'EXECUTE')) THEN missing := missing || 'cbc_worker lacks 011 grants'; END IF;
    IF has_function_privilege('cbc_worker', 'public.app_expire_stale_scans_internal(uuid,integer,integer)', 'EXECUTE')
       OR has_function_privilege('cbc_worker', 'public.app_expire_stale_scans(integer)', 'EXECUTE') THEN missing := missing || 'cbc_worker has tenant or internal privileges'; END IF;
    IF has_table_privilege('cbc_app', 'public.provider_budget_usage', 'SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege('cbc_worker', 'public.provider_budget_usage', 'SELECT,INSERT,UPDATE,DELETE') THEN missing := missing || 'direct access to provider_budget_usage'; END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.provider_budget_usage'::regclass) THEN missing := missing || 'RLS off on provider_budget_usage'; END IF;
  END IF;
  IF cardinality(missing) > 0 THEN
    RAISE EXCEPTION 'migration 011 prerequisite NOT satisfied: %', array_to_string(missing, '; ');
  END IF;
  RAISE NOTICE 'migration 011 prerequisite satisfied';
END
$verify$;
