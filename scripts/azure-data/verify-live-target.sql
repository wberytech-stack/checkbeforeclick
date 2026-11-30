-- READ-ONLY isolation facts for the live target (operational verification stage R11; run by verify-live-target.ps1 in a
-- read-only session against cbc_cleanstart). Prints ONE JSON line. Changes nothing; reads only catalogs; never reads cbc_prod data.
SELECT json_build_object(
  'database', current_database(),
  'serverVersion', current_setting('server_version'),
  'isolation', json_build_object(
    'prodExists', EXISTS (SELECT 1 FROM pg_database WHERE datname = 'cbc_prod'),
    -- cluster-wide roles: they must be unable to create anything in the production database and own nothing here
    'appCreateOnProd', (SELECT has_database_privilege('cbc_app', d.oid, 'CREATE') FROM pg_database d WHERE d.datname = 'cbc_prod'),
    'workerCreateOnProd', (SELECT has_database_privilege('cbc_worker', d.oid, 'CREATE') FROM pg_database d WHERE d.datname = 'cbc_prod'),
    'appConnectProd', (SELECT has_database_privilege('cbc_app', d.oid, 'CONNECT') FROM pg_database d WHERE d.datname = 'cbc_prod'),
    'workerConnectProd', (SELECT has_database_privilege('cbc_worker', d.oid, 'CONNECT') FROM pg_database d WHERE d.datname = 'cbc_prod'),
    'appCreateInPublic', has_schema_privilege('cbc_app', 'public', 'CREATE'),
    'workerCreateInPublic', has_schema_privilege('cbc_worker', 'public', 'CREATE'),
    'appOwnedObjects', (SELECT count(*) FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname = 'cbc_app'),
    'workerOwnedObjects', (SELECT count(*) FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname = 'cbc_worker'),
    'databaseOwnerIsRuntimeRole', (SELECT r.rolname IN ('cbc_app', 'cbc_worker') FROM pg_database d JOIN pg_roles r ON r.oid = d.datdba WHERE d.datname = current_database())
  )
)::text;
