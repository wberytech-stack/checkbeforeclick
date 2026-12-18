# Gate 008F: worker identity provisioning separated from scheduled activation

Founder-scoped correction for blocker B2 (`docs/azure/ordered-commands-20261129.md`). Narrow IaC, guard and test change only. Nothing deployed, provisioned, activated or called.

## Problem
`cbc_worker` must be mapped to the worker's managed identity before migration 008, but the identity was created only with the scheduled job, and the what-if guard demanded it be a `Create` in that same deployment.

## Change
- `azure-url-worker-job.bicep`: `provisionWorkerIdentity` (default false) creates the identity alone; `schemaPrerequisitesVerified` (default false) is a third opt-in for the job; `enableJob = deployWorker && allowPaidProvider && schemaPrerequisitesVerified`; `enableIdentity = provisionWorkerIdentity || enableJob`. Role assignments and the job stay on `enableJob`. Provider caps unchanged (96/day, 2,000/month).
- `check-cleanstart-whatif.mjs`: new component `worker-identity` (only the identity, `Create` or idempotent `NoChange`; any job, role assignment or other change refused). Component `worker` now requires the identity to exist unchanged and refuses to create or modify it, so the schedule cannot be applied before the identity and, by the operator sequence, the database mapping.
- `validate-compiled-iac.mjs`: worker identity condition must be `provisionWorkerIdentity` or the full three-flag job path; job and grants need all three flags; new parameters default false.
- Tests: worker IaC regex and 7 new mutations; what-if W05-W07 and NI01-NI13; compiled validator 6 new mutations; deployment-contract ordering checks.

## Schema prerequisite evidence (founder follow-up)
The job additionally needs `schemaEvidenceSha256` (64 chars; Bicep `length(...) == 64`) and is tagged with it. `verify-schema-011.sql` now ends with a one-line JSON evidence record (database, UTC time, md5 of the installed 011 function bodies, role flags, table/RLS counts). `check-schema-evidence.mjs` validates it offline; `check-cleanstart-whatif.mjs --component worker` requires `--schema-evidence <file>` and a job tag equal to the file's SHA-256. The disposable harness captures real evidence with `psql -o` and asserts it against `schema-011-expected.json`.

## Limits (stated, not hidden)
- The evidence is machine-produced by the database but run by the operator; tooling cannot stop a fabricated file. Controls: the exact-function-body hash, recency, database binding, the guard's tag/hash binding, the worker's own `schema_011` refusal to claim, and the guard's pre-existing-identity requirement.
- A `Modify` shown for an unchanged identity (what-if noise) is refused fail-closed; review it manually.
- Not exercised: Bicep compilation locally (CI `compiled-iac` compiles it), live what-if, real Azure behaviour.

## Out of scope
Any apply, deployment, role mapping, migration or provider call.

## Independent review (fresh-context reviewer, read-only)
No way found to create the job, a grant or provider access with only `provisionWorkerIdentity`, or the job without all three flags; caps unchanged. Fixed after review: compiled-validator identity condition now exact (`or(provisionWorkerIdentity, and(...))`, no negation) with 3 added mutations; negation refused on job and grants; 4 added negative/positive what-if tests; stale docs corrected. Codex review of the final SHA remains pending (comment 7264568406); not duplicated.

## Final review (second fresh-context reviewer, delta after b9659a2) and fixes
Fixed: (1) the CLIs were a silent no-op under Windows or spaced paths (main-guard) - now `fileURLToPath`, with spaced-path CLI tests; (2) the evidence record now recomputes the grant/RLS/object checks as booleans and derives `result` from them, functions are keyed by signature with SECURITY DEFINER and config in the digest, psql command tags tolerated, max age bounded; (3) `-X -q` in the capture command; (4) the network and identity-only guards no longer need `publicOrigin` or OIDC values (they do not exist yet at R6), web and worker still do; (5) runbook order, stale text, secrets scratch directory outside the repo, PowerShell 5.1 RNG; (6) collector: separator-bounded repository check, relative `-OutDir`, empty or unparsable output is a failure, manifest hashes recomputed in CI.
Residual, stated: Bicep can only check `length == 64` of `schemaEvidenceSha256` (no hex or content check; the what-if guard and review are the control); the schema evidence alone is bound to a database name; the operational stage R11 now adds `live-target-evidence` (authenticated server resource ID and FQDN, `cbc_worker`/`cbc_app` mapped to exactly the worker/web principal IDs, isolation facts, schema-evidence hash) and the worker what-if guard refuses without it and without `--principal-id`. Not exercised live: `pgaadauth_list_principals` output shape (the script fails closed). A fabricated pair of files still passes tooling; junction or 8.3-name tricks can bypass the collector's repository-path refusal.
