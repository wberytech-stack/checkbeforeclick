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

-- Recorded evidence (Gate 008F follow-up). Reached ONLY if the check above passed (ON_ERROR_STOP=1 aborts on the exception).
-- Capture it with psql's own output option so no shell re-encodes it, then validate it offline:
--   psql "<owner connection>" -v ON_ERROR_STOP=1 -At -o schema-011-evidence.json -f scripts/azure-data/verify-schema-011.sql
--   node scripts/azure-data/check-schema-evidence.mjs --evidence schema-011-evidence.json
-- It holds no secrets: database name, server version, UTC time, md5 of the installed function bodies, role flags.
SELECT json_build_object(
  'schema', 'cbc.schema-evidence.v1',
  'script', 'verify-schema-011.sql',
  'result', 'pass',
  'database', current_database(),
  'serverVersion', current_setting('server_version'),
  'checkedAtUtc', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'functions', (SELECT json_object_agg(p.proname, md5(replace(p.prosrc, E'\r', '')) ORDER BY p.proname)
                  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND p.proname IN ('app_expire_stale_scans', 'app_expire_stale_scans_batch', 'app_expire_stale_scans_internal',
                       'app_provider_budget_reserve', 'app_release_scan_job', 'app_claim_scan_jobs', 'app_complete_scan_job')),
  'roles', (SELECT json_object_agg(rolname, json_build_object('login', rolcanlogin, 'super', rolsuper, 'createdb', rolcreatedb,
                       'createrole', rolcreaterole, 'bypassrls', rolbypassrls, 'inherit', rolinherit) ORDER BY rolname)
              FROM pg_roles WHERE rolname IN ('cbc_app', 'cbc_worker')),
  'workerMemberOfApp', pg_has_role('cbc_worker', 'cbc_app', 'MEMBER'),
  'appMemberOfWorker', pg_has_role('cbc_app', 'cbc_worker', 'MEMBER'),
  'tables', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')),
  'rlsTables', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relrowsecurity)
)::text;
