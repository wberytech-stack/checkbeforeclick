#!/usr/bin/env bash
# Gate 008A - disposable PostgreSQL 16 validation of migrations 001-011 and the Azure data-plane code.
#
# Creates a throwaway cluster in a temporary directory, listening ONLY on 127.0.0.1 (no Unix socket outside
# the temp directory), with random one-time passwords. Applies the migrations as the cluster owner, creates
# the least-privileged runtime role cbc_app, runs scripts/azure-data/validate-data-plane-db.ts as cbc_app,
# then stops the cluster and deletes the directory (also on failure). Touches no other database.
#
# Usage:  scripts/azure-data/run-disposable-db.sh
# Env:    PG_BIN (default /usr/lib/postgresql/16/bin), CBC_TEST_PG_PORT (default 55433),
#         CBC_TEST_PG_OS_USER (default postgres; initdb refuses to run as root)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PG_BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"
PORT="${CBC_TEST_PG_PORT:-55433}"
OS_USER="${CBC_TEST_PG_OS_USER:-postgres}"
ISSUER="https://cbc-test.ciamlogin.example/00000000-0000-4000-8000-000000000001/v2.0"

if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then echo "port $PORT is in use; set CBC_TEST_PG_PORT" >&2; exit 2; fi

WORK="$(mktemp -d)"
chmod 700 "$WORK"
cleanup() {
  as_pg "$PG_BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$WORK"
  unset CBC_DATABASE_URL CBC_DATABASE_SSL CBC_TEST_OWNER_URL CBC_TEST_WORKER_URL CBC_TEST_ISSUER PGPASSWORD
}
trap cleanup EXIT

as_pg() { if [ "$(id -u)" = 0 ]; then runuser -u "$OS_USER" -- "$@"; else "$@"; fi; }
if [ "$(id -u)" = 0 ]; then chown "$OS_USER" "$WORK"; fi

# CBC_TEST_OWNER_MODE=azure-like (Gate 008D): the migration owner is NOT a superuser, as on Azure Database for
# PostgreSQL, where the admin is a member of azure_pg_admin with CREATEDB/CREATEROLE but no SUPERUSER/BYPASSRLS.
# A separate bootstrap superuser (the platform) only creates those roles; everything else runs as cbc_owner.
OWNER_MODE="${CBC_TEST_OWNER_MODE:-superuser}"
case "$OWNER_MODE" in superuser|azure-like) ;; *) echo "CBC_TEST_OWNER_MODE must be superuser or azure-like" >&2; exit 2 ;; esac
OWNER_PW="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
BOOT_PW="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
APP_PW="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
WORKER_PW="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
INIT_USER=cbc_owner; INIT_PW="$OWNER_PW"
if [ "$OWNER_MODE" = azure-like ]; then INIT_USER=cbc_platform_bootstrap; INIT_PW="$BOOT_PW"; fi
printf '%s\n' "$INIT_PW" > "$WORK/pw"; chmod 600 "$WORK/pw"
if [ "$(id -u)" = 0 ]; then chown "$OS_USER" "$WORK/pw"; fi

as_pg "$PG_BIN/initdb" -D "$WORK/data" -U "$INIT_USER" --pwfile="$WORK/pw" --auth=scram-sha-256 -E UTF8 >/dev/null
rm -f "$WORK/pw"
as_pg "$PG_BIN/pg_ctl" -D "$WORK/data" -l "$WORK/log" -w \
  -o "-c listen_addresses=127.0.0.1 -c port=$PORT -c unix_socket_directories=$WORK" start >/dev/null

if [ "$OWNER_MODE" = azure-like ]; then
  PGPASSWORD="$BOOT_PW" psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PORT" -U cbc_platform_bootstrap -d postgres \
    -c "CREATE ROLE azure_pg_admin NOLOGIN" \
    -c "CREATE ROLE cbc_owner LOGIN NOSUPERUSER NOBYPASSRLS CREATEDB CREATEROLE PASSWORD '$OWNER_PW'" \
    -c "GRANT azure_pg_admin TO cbc_owner"
  echo "owner mode: azure-like (cbc_owner is NOSUPERUSER NOBYPASSRLS CREATEDB CREATEROLE, member of azure_pg_admin)"
fi
unset BOOT_PW
export PGPASSWORD="$OWNER_PW"
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PORT" -U cbc_owner)
# Fail closed if the owner is not what this mode claims.
SU="$("${PSQL[@]}" -d postgres -Atc "SELECT rolsuper::text || ',' || rolbypassrls::text FROM pg_roles WHERE rolname = current_user")"
if [ "$OWNER_MODE" = azure-like ] && [ "$SU" != "false,false" ]; then echo "azure-like owner is privileged ($SU)" >&2; exit 1; fi
"${PSQL[@]}" -d postgres -c "CREATE DATABASE cbc_test"
# Runtime role BEFORE 002, so 002's conditional grants apply (as on a real server).
"${PSQL[@]}" -d cbc_test -c "CREATE ROLE cbc_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '$APP_PW'" \
  -c "REVOKE ALL ON DATABASE cbc_test FROM PUBLIC" -c "GRANT CONNECT ON DATABASE cbc_test TO cbc_app" \
  -c "REVOKE CREATE ON SCHEMA public FROM PUBLIC" \
  -c "CREATE ROLE cbc_worker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD '$WORKER_PW'" \
  -c "GRANT CONNECT ON DATABASE cbc_test TO cbc_worker"
for m in "$ROOT"/infra/db/migrations/00[1-8]_*.sql; do
  echo "apply $(basename "$m")"
  PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -d cbc_test -f "$m"
done
"${PSQL[@]}" -d cbc_test -c "INSERT INTO public.trusted_identity_issuers (issuer, description) VALUES ('$ISSUER', 'disposable test issuer')"

export CBC_DATABASE_URL="postgres://cbc_app:$APP_PW@127.0.0.1:$PORT/cbc_test"
export CBC_DATABASE_SSL=false
export CBC_TEST_OWNER_URL="postgres://cbc_owner:$OWNER_PW@127.0.0.1:$PORT/cbc_test"
export CBC_TEST_WORKER_URL="postgres://cbc_worker:$WORKER_PW@127.0.0.1:$PORT/cbc_test"
export CBC_TEST_ISSUER="$ISSUER"
unset PGPASSWORD
cd "$ROOT"
node --conditions=react-server --experimental-transform-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning scripts/azure-data/validate-data-plane-db.ts

# Separate, short-lived runtime-role tests for the OIDC one-time replay ledger.
node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/azure-data/validate-oidc-state-db.ts

# Session security: durable identity binding, expiry, revocation, and atomic rotation.
node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/azure-data/validate-auth-sessions-db.ts

# Baseline suites validate the historical data-plane contract through 008.
# Migration 009 intentionally REVOKES legacy browser result writers and the
# separate worker acknowledgment, so validate those baseline contracts first.
# Worker-only transactional outbox, concurrent claims and lease replay protection.
node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/azure-data/validate-scan-outbox-db.ts

# Apply 009 only to this disposable cluster; validate FINAL hardened grants,
# lease-bound atomic scan/evidence completion, replay, tenant isolation and rollback.
echo "apply 009_worker_scan_completion.sql"
PGPASSWORD="$OWNER_PW" PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -d cbc_test -f "$ROOT/infra/db/migrations/009_worker_scan_completion.sql"
node scripts/azure-data/validate-worker-completion-db.mjs

# Verify the composite tenant FK on the same disposable cluster. The existing
# worker-completion suite above validates migration 009 before hardening 010.
echo "apply 010_outbox_composite_fk.sql"
PGPASSWORD="$OWNER_PW" PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -d cbc_test -f "$ROOT/infra/db/migrations/010_outbox_composite_fk.sql"
node scripts/azure-data/validate-outbox-composite-fk-db.mjs

# 011: age-independent stale-scan expiry, tenant-fair claiming, platform provider budget.
echo "apply 011_scan_expiry_fairness_budget.sql"
PGPASSWORD="$OWNER_PW" PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -d cbc_test -f "$ROOT/infra/db/migrations/011_scan_expiry_fairness_budget.sql"
node scripts/azure-data/validate-expiry-fairness-budget-db.mjs
node --import ./scripts/azure-auth/resolve-ts.mjs --conditions=react-server --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/azure-data/validate-worker-budget-loop-db.mjs

# Read-only release preflight: verify final schema RLS, web/worker separation,
# protected table grants and the exact allowed/retired function surfaces.
# This command refuses any host other than 127.0.0.1 and database != cbc_test.
node scripts/azure-data/azure-runtime-preflight.mjs --disposable

# Cross-branch product contract: authenticated scan -> durable outbox ->
# lease-bound worker completion -> RLS-filtered evidence -> browser UI parser.
# Uses only the same disposable loopback PostgreSQL cluster.
node --import ./scripts/azure-auth/resolve-ts.mjs --conditions=react-server --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/azure-data/validate-first-scan-db.mjs

# Tenant scan admission: concurrent submissions, per-tenant limits, no rows for rejected requests.
node --import ./scripts/azure-auth/resolve-ts.mjs --conditions=react-server --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/azure-data/validate-scan-admission-db.mjs

# Optional real-browser logout/revocation test (needs a prior `CBC_AZURE_ONLY_MODE=1 next build` and Playwright).
if [ "${CBC_BROWSER_E2E:-}" = "1" ]; then
  node --import ./scripts/azure-auth/resolve-ts.mjs --conditions=react-server --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/azure-data/validate-browser-logout-e2e.mjs
fi

# Deployment prerequisite check (operator script) must pass on a database with 011, and must FAIL after the rollback below.
echo "verify 011 prerequisite (present)"
PGPASSWORD="$OWNER_PW" "${PSQL[@]}" -d cbc_test -v ON_ERROR_STOP=1 -f "$ROOT/scripts/azure-data/verify-schema-011.sql"
# Recorded evidence: captured with psql -o (as the operator will), validated against the committed expected function bodies.
EVID_FILE="$(mktemp)"
PGPASSWORD="$OWNER_PW" "${PSQL[@]}" -d cbc_test -v ON_ERROR_STOP=1 -At -o "$EVID_FILE" -f "$ROOT/scripts/azure-data/verify-schema-011.sql" >/dev/null 2>&1
[ -n "${CBC_EVIDENCE_OUT:-}" ] && cp "$EVID_FILE" "$CBC_EVIDENCE_OUT"   # maintainers: regenerate schema-011-expected.json from this
node "$ROOT/scripts/azure-data/check-schema-evidence.mjs" --evidence "$EVID_FILE" --database cbc_test --max-age-hours 1
node "$ROOT/scripts/azure-data/test-schema-evidence.mjs" "$EVID_FILE"
if node "$ROOT/scripts/azure-data/check-schema-evidence.mjs" --evidence "$EVID_FILE" --database cbc_cleanstart >/dev/null 2>&1; then echo "FAIL: evidence for cbc_test accepted as cbc_cleanstart"; exit 1; fi
rm -f "$EVID_FILE"
# Live-target isolation facts: the SQL must run read-only on the disposable cluster and its output shape must pass the checker.
FACTS_FILE="$(mktemp)"
PGPASSWORD="$OWNER_PW" PGOPTIONS="-c default_transaction_read_only=on" "${PSQL[@]}" -d cbc_test -At -o "$FACTS_FILE" -f "$ROOT/scripts/azure-data/verify-live-target.sql"
node "$ROOT/scripts/azure-data/check-live-target-evidence.mjs" --facts "$FACTS_FILE" --database cbc_test
rm -f "$FACTS_FILE"

# Rollback rehearsal for 011 (disposable cluster only; runs LAST because it removes the 011 objects).
echo "rehearse 011 rollback"
PGPASSWORD="$OWNER_PW" PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -d cbc_test -f "$ROOT/infra/db/rollback/011_scan_expiry_fairness_budget_down.sql"
node scripts/azure-data/validate-011-rollback-db.mjs

echo "verify 011 prerequisite (absent after rollback must fail)"
if PGPASSWORD="$OWNER_PW" "${PSQL[@]}" -d cbc_test -v ON_ERROR_STOP=1 -f "$ROOT/scripts/azure-data/verify-schema-011.sql" >/dev/null 2>&1; then
  echo "FAIL: prerequisite check passed on a schema without 011"; exit 1
fi
echo "PASS: prerequisite check rejects a schema without 011"
