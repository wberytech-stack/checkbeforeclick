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

-- Recorded evidence (Gate 008F follow-up). It is printed even if the check above RAISED when psql runs without ON_ERROR_STOP,
-- so the grant, RLS and object checks are recomputed here as booleans and "result" is derived from them: a record can only say
-- "pass" if every check is true. Capture with -X (ignore ~/.psqlrc), -q (no command tags) and -o (no shell re-encoding):
--   psql "<owner connection>" -X -q -v ON_ERROR_STOP=1 -At -o schema-011-evidence.json -f scripts/azure-data/verify-schema-011.sql
--   node scripts/azure-data/check-schema-evidence.mjs --evidence schema-011-evidence.json
-- It holds no secrets: database name, server version, UTC time, a digest per installed function (body, SECURITY DEFINER, config), role flags.
WITH c AS (
  SELECT
    (to_regprocedure('public.app_expire_stale_scans(integer)') IS NOT NULL
     AND to_regprocedure('public.app_expire_stale_scans_batch(integer,integer)') IS NOT NULL
     AND to_regprocedure('public.app_expire_stale_scans_internal(uuid,integer,integer)') IS NOT NULL
     AND to_regprocedure('public.app_provider_budget_reserve(text,integer,integer,integer)') IS NOT NULL
     AND to_regprocedure('public.app_release_scan_job(uuid,uuid)') IS NOT NULL
     AND to_regprocedure('public.app_claim_scan_jobs(integer,integer)') IS NOT NULL
     AND to_regprocedure('public.app_complete_scan_job(uuid,uuid,text,text,integer,integer,text,text,integer,jsonb,jsonb)') IS NOT NULL
     AND to_regclass('public.provider_budget_usage') IS NOT NULL AND to_regclass('public.scans_outstanding_org_idx') IS NOT NULL) AS objects_present
), g AS (
  SELECT
    COALESCE(has_function_privilege('cbc_app', 'public.app_expire_stale_scans(integer)', 'EXECUTE'), false) AS app_tenant_expiry,
    NOT (COALESCE(has_function_privilege('cbc_app', 'public.app_expire_stale_scans_batch(integer,integer)', 'EXECUTE'), true)
      OR COALESCE(has_function_privilege('cbc_app', 'public.app_provider_budget_reserve(text,integer,integer,integer)', 'EXECUTE'), true)
      OR COALESCE(has_function_privilege('cbc_app', 'public.app_release_scan_job(uuid,uuid)', 'EXECUTE'), true)
      OR COALESCE(has_function_privilege('cbc_app', 'public.app_expire_stale_scans_internal(uuid,integer,integer)', 'EXECUTE'), true)) AS app_no_worker_privileges,
    COALESCE(has_function_privilege('cbc_worker', 'public.app_expire_stale_scans_batch(integer,integer)', 'EXECUTE')
      AND has_function_privilege('cbc_worker', 'public.app_provider_budget_reserve(text,integer,integer,integer)', 'EXECUTE')
      AND has_function_privilege('cbc_worker', 'public.app_release_scan_job(uuid,uuid)', 'EXECUTE'), false) AS worker_has_grants,
    NOT (COALESCE(has_function_privilege('cbc_worker', 'public.app_expire_stale_scans_internal(uuid,integer,integer)', 'EXECUTE'), true)
      OR COALESCE(has_function_privilege('cbc_worker', 'public.app_expire_stale_scans(integer)', 'EXECUTE'), true)) AS worker_no_tenant_or_internal,
    NOT (COALESCE(has_table_privilege('cbc_app', 'public.provider_budget_usage', 'SELECT,INSERT,UPDATE,DELETE'), true)
      OR COALESCE(has_table_privilege('cbc_worker', 'public.provider_budget_usage', 'SELECT,INSERT,UPDATE,DELETE'), true)) AS no_direct_budget_table_access,
    COALESCE((SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.provider_budget_usage')), false) AS budget_table_rls
)
SELECT json_build_object(
  'schema', 'cbc.schema-evidence.v1',
  'script', 'verify-schema-011.sql',
  'result', CASE WHEN c.objects_present AND g.app_tenant_expiry AND g.app_no_worker_privileges AND g.worker_has_grants
                  AND g.worker_no_tenant_or_internal AND g.no_direct_budget_table_access AND g.budget_table_rls THEN 'pass' ELSE 'fail' END,
  'checks', json_build_object('objects_present', c.objects_present, 'app_tenant_expiry', g.app_tenant_expiry, 'app_no_worker_privileges', g.app_no_worker_privileges,
             'worker_has_grants', g.worker_has_grants, 'worker_no_tenant_or_internal', g.worker_no_tenant_or_internal,
             'no_direct_budget_table_access', g.no_direct_budget_table_access, 'budget_table_rls', g.budget_table_rls),
  'database', current_database(),
  'serverVersion', current_setting('server_version'),
  'checkedAtUtc', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  -- keyed by full signature (overloads cannot hide); value = md5(body):SECURITY DEFINER:function config (search_path etc.)
  'functions', (SELECT json_object_agg(p.proname || '(' || oidvectortypes(p.proargtypes) || ')', md5(replace(p.prosrc, E'\r', '')) || ':' || p.prosecdef::text || ':' || COALESCE(array_to_string(p.proconfig, ','), '') ORDER BY p.proname || '(' || oidvectortypes(p.proargtypes) || ')')
                  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND p.proname IN ('app_expire_stale_scans', 'app_expire_stale_scans_batch', 'app_expire_stale_scans_internal',
                       'app_provider_budget_reserve', 'app_release_scan_job', 'app_claim_scan_jobs', 'app_complete_scan_job')),
  'roles', (SELECT json_object_agg(rolname, json_build_object('login', rolcanlogin, 'super', rolsuper, 'createdb', rolcreatedb,
                       'createrole', rolcreaterole, 'bypassrls', rolbypassrls, 'inherit', rolinherit) ORDER BY rolname)
              FROM pg_roles WHERE rolname IN ('cbc_app', 'cbc_worker')),
  'workerMemberOfApp', COALESCE(pg_has_role('cbc_worker', 'cbc_app', 'MEMBER'), true),
  'appMemberOfWorker', COALESCE(pg_has_role('cbc_app', 'cbc_worker', 'MEMBER'), true),
  'tables', (SELECT count(*) FROM pg_class c2 JOIN pg_namespace n ON n.oid = c2.relnamespace WHERE n.nspname = 'public' AND c2.relkind IN ('r', 'p')),
  'rlsTables', (SELECT count(*) FROM pg_class c2 JOIN pg_namespace n ON n.oid = c2.relnamespace WHERE n.nspname = 'public' AND c2.relkind IN ('r', 'p') AND c2.relrowsecurity)
)::text
FROM c, g;
