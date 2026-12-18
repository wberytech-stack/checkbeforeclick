# Release manifest: Azure customer acceptance candidate (DRAFT, nothing deployed)

Prepared 2026-11-29 for founder review. This records what the candidate contains and how to undo it. It authorizes nothing:
merge, deployment, migration application, configuration and paid provider calls remain founder-only (AGENTS.md 6.3, 8, 9, 20).

## 1. Source
| Item | Value |
| --- | --- |
| Repository | wberytech-stack/checkbeforeclick |
| Candidate branch / PR | `gate-008b-azure-oidc-foundation` / draft PR #59 (base `master`) |
| Candidate code commit | `b39d73d` (2026-12-16; hosted CI green on this exact SHA: azure-oidc-validate #294 `oidc` and `compiled-iac`, data-plane-validate #245 `data-plane`). Previous candidate `659dbbf`; see section 8 |
| `master` at preparation | `c8c4d6ba95c15003b054cc6980cdb8e0694fa38c` |
| Companion PR | draft PR #58 (`gate-008a-azure-data-plane`, head `8641e3b`); #59 carries a temporary copy of the PG pool from #58. Merge #58 first, then #59 |
| Pre-merge gate | final-SHA CI green; Codex review of the final SHA (request comment 7264568406 pending); founder approval naming Vercel (see `release-path-exact-changes.md`) |

Key commits since the last Codex-reviewed SHA `f829f2a`: `ef9da1d` accessibility, `46d5fb6`/`e1af9bb` admission control, `e53392d` design validation, `9ad78f3` logout fix,
`77e04ce` migration 011, `1aff164` worker controls, `e3107ac` Tier 0 auth limiter, `db3673a` UI/loading/governance sheets, `61af7bf` stabilization fixes (preflight fixture,
runtime import, job-first lock order, stress and budget-loop tests), `5f7ac45` rollback rehearsal and inventory script.

## 2. Database migrations (apply in order, by an approved runbook, to the clean-start `cbc_cleanstart` database only)
| # | File | sha256 (first 16) | Notes |
| --- | --- | --- | --- |
| 001-005 | initial schema, tenant isolation, fast path, identity/integrity | de7774bf17695cbd, bb2d5683722e86f7, 50af7e98d2475bcd, 89776443d1dae5fb, f108b46b72a0a7bb | validated on disposable PG 16 |
| 006-007 | OIDC login state, durable sessions | 09896288a30b391c, 6bc7aa76bae2ab8b | |
| 008-010 | scan outbox, lease-bound completion, composite tenant FK | d62184fb15afa891, 49686a9c7c154459, 6988a5ce33d541d8 | |
| **011** | expiry, tenant-fair claim, provider budget, release | 78efd44a539ee2fe | additive; replaces `app_claim_scan_jobs` (same signature); **draft, never applied anywhere** |

**Ordering rule (important):** apply 011 **before** the new web image or worker job runs. The web calls `app_expire_stale_scans` on every scan submission (without 011 every
submission returns 503) and the worker reserves budget through `app_provider_budget_reserve` (without 011 no job is processed; jobs stay queued, never completed wrongly).
Rollback ordering is the reverse: previous images first, then `infra/db/rollback/011_scan_expiry_fairness_budget_down.sql`.

## 3. Configuration (names only; no values here)
Web (existing): `CBC_AZURE_ONLY_MODE`, `CBC_AZURE_PUBLIC_ORIGIN`, `CBC_AZURE_OIDC_ISSUER`, `CBC_AZURE_OIDC_CLIENT_ID`, `CBC_AZURE_OIDC_STATE_ACTIVE_KID`, `CBC_AZURE_OIDC_STATE_KEYS`,
`CBC_AZURE_OIDC_CLIENT_CERT_PEM_B64`, `CBC_AZURE_OIDC_CLIENT_PRIVATE_KEY_PEM_B64`, `CBC_DATABASE_URL`, `CBC_DATABASE_AUTH`, `CBC_DATABASE_SSL` (Key Vault references per the IaC).
New, **optional**, not set by any IaC template (defaults apply): `CBC_AZURE_TRUSTED_CLIENT_IP_HEADER`, `CBC_AZURE_TRUSTED_PROXY_HOPS` (leave unset until the ingress header is verified, `tier0-auth-abuse-protection.md`).
Worker (existing): `CBC_WORKER_DATABASE_URL`, `CBC_WORKER_AZURE_CLIENT_ID`, `CBC_WORKER_DATABASE_SSL`, `CBC_WEB_RISK_API_KEY`.
New worker controls, **optional**, defaults reproduce reviewed behaviour: `CBC_WORKER_BATCH_SIZE`=1, `CBC_WORKER_CONCURRENCY`=1, `CBC_WORKER_LEASE_SECONDS`=120, `CBC_WORKER_MAX_WORK_MS`=60000,
`CBC_WORKER_EXPIRE_AFTER_SECONDS`=3600, `CBC_WORKER_PROVIDER_DAILY_CAP`=300, `CBC_WORKER_PROVIDER_MONTHLY_CAP`=5000. The scheduled job needs three opt-ins (`deployWorker`, `allowPaidProvider`, `schemaPrerequisitesVerified`) plus `schemaEvidenceSha256`, the hash of recorded `verify-schema-011.sql` output validated by `check-schema-evidence.mjs`; the identity alone is provisioned with `provisionWorkerIdentity` (Gate 008F). Changing any is a founder decision (spend); invalid values abort the run. The IaC (`azure-url-worker-job.bicep`) and the cutover profile now declare the two caps explicitly as 96/day and 2000/month with schedule `*/5 * * * *`; declared only, not applied.
Images: `Dockerfile.azure-web`, `Dockerfile.azure-worker`; the Azure-native flavor is build-and-validate unless the founder dispatches `azure-deploy.yml`.

## 4. Test evidence (executed; reproduce with the commands shown)
| Evidence | Command / location | Result at preparation |
| --- | --- | --- |
| Type check, lint | `npx tsc --noEmit`; `npx eslint .` | clean; 0 errors |
| Hosted CI on `db3673a` | GitHub Actions | `oidc`, `compiled-iac`, Vercel preview: success; **`data-plane`: failed** (preflight fixture, my regression) |
| Fix for that failure | commit `61af7bf` plus every offline data-plane step re-run locally | preflight 17, db-config 60, scan-worker 14, controls 11, url-processor 14, web-risk 8, runtime 8, what-if 134, worker IaC 32: pass. **Hosted CI on `2237805` (docs-only on top of code commit `5f7ac45`): `oidc`, `data-plane`, `compiled-iac` all success** |
| Real PostgreSQL 16 harness (migrations 001-011) | `bash scripts/azure-data/run-disposable-db.sh` | all suites pass incl. 011 (13), budget-exhaustion loop (3), rollback rehearsal (3), admission (6), first-scan (18), preflight |
| Browser logout / revocation | `CBC_BROWSER_E2E=1` harness | BL01-BL10 pass |
| Offline route / limiter / headers / theme | `scripts/azure-auth/test-*.ts` | 52 / 10 / 4 / 18 |
| Visual and accessibility | `docs/design/validation/` screenshots, axe and keyboard audit (earlier) | no open defects |
| **Not exercised** | live Entra, live PostgreSQL, Key Vault, Azure ingress headers, Web Risk, Vercel | requires founder-run steps in `live-acceptance-sequence.md` |

## 5. Rollback
| Layer | Procedure | Data effect |
| --- | --- | --- |
| Web | previous Container Apps revision (activate it, or `minReplicas` 0) | none; sessions are opaque DB rows |
| Worker | disable the job schedule; previous image | in-flight lease expires and is retried (at-least-once) |
| Database 011 | stop worker schedule, previous images, run `infra/db/rollback/011_..._down.sql` (rehearsed on disposable PG) | budget history dropped; failed scans stay failed |
| Database 001-010 | clean-start DB only: drop/recreate `cbc_cleanstart` (no customer data before S5) | all data |
| Source | revert commit(s) via a founder merge; never history rewrite | none |
| Vercel | re-point Production Branch or promote the previous deployment | none |

## 6. Known risks carried into acceptance
* Provider-budget exhaustion cannot loop unboundedly: denial releases the job without consuming an attempt or budget, costs ~4 cheap statements per scheduled run, and a starved scan is failed explicitly as "unknown" after 3600 s (tests L01-L02).
* A crash after a budget reservation consumes that unit and a retry reserves another (conservative; bounded by 8 attempts and the caps).
* Per-client auth limiting is off until the ingress header is verified; aggregate limits and a single staging replica apply.
* Worker drain capacity (batch 1, one run per cron tick) is the real throughput limit; the budget defaults must not be raised without raising it deliberately.

## 7. Release-freeze update (2026-11-29)
Changes after the first manifest, all defects or acceptance prerequisites (no feature expansion):
* Independent fresh-context review of `f829f2a..8a4ea0f` (`independent-review-procedure.md`): no P0/P1; the P2 governance-patch inconsistency and the P3 items are fixed (migration 011 hash above changed: viewers excluded and a one-hour minimum age in the tenant expiry, test E07; limiter hardening; inventory output ignored).
* Migration 011 is now an enforced deployment prerequisite: `verify-schema-011.sql` (operator gate, harness-tested both present and absent), worker attestation refuses to claim without 011 (tests R09 and L04), web fails closed with 503.
* Customer wording: in-progress, delayed-queue, polling-timeout and failed/expired states state plainly that no safety assessment was completed (tests in `test-scan-ui.ts`); the 429 message notes in-progress checks count toward the limit.
* `measure-live-performance.mjs` and `operator-checklist.md` added for live acceptance.
Codex review of the final SHA is still requested (comment 7264568406) and unanswered.

## 8. Update 2026-12-16: strict scan-status parsing (from PR #62)
* Defect: the browser parser accepted any scan `status` whose string form was valid (`String(s.status)`), so `["complete"]` or an object with a `toString` returning `"complete"` passed validation. Defense in depth only; the server returns plain strings.
* Change: commits `7f5e7e7` and `34493b6` from stacked draft PR #62, cherry-picked as `4808fe2` (tests) and `b39d73d` (fix) onto `8b8a756`. No other file changed.
* Evidence: with the tests alone, `scripts/azure-auth/test-scan-ui.ts` failed (`Missing expected exception`); with the fix, 72 PASS. Hosted CI on `b39d73d`: azure-oidc-validate #294 (`oidc`, `compiled-iac`) and data-plane-validate #245 (`data-plane`) success, including TypeScript.
* PR #62 is now contained in this branch; closing it is a founder decision.
* The pending Codex review covered the earlier SHA; this two-commit diff is the only code change since `8b8a756`.
