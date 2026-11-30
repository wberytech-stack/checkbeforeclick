# Operator checklist: inventory to controlled deployment (single document, DRAFT)

For the founder or an approved operator. No agent has Azure, Entra, Vercel or GitHub-settings access. Tick each box, keep evidence locally, **stop at the first failure**.
Each stage names its approval; none is implied by this document (AGENTS.md 3, 6.3, 8, 9, 20). Reference detail: `release-manifest.md`, `live-acceptance-sequence.md`,
`gate-008d-cutover-readiness.md`, `gate-008e-private-network.md`, `release-path-exact-changes.md`, `tier0-auth-abuse-protection.md`.

## RELEASE ORDER (authoritative; the numbered sections below are reference detail, executed in THIS order)
Tick each step only after its evidence exists. Commands: `ordered-commands-20261129.md` ("OC" below). Stop at the first failure. Every step marked **founder** needs your own approval in your own words, naming the environment (and the image digest where one exists).

| # | Step | Who / approval | Evidence kept locally | Commands |
| --- | --- | --- | --- | --- |
| R0 | Final SHA chosen; hosted CI green on exactly it; Codex (pending, comment 7264568406, do not re-request) or the alternative review has no open finding | founder | CI links, review record | section 0 below |
| R1 | Read-only inventory with the PowerShell collector; fill `subscriptionId`/`tenantId` locally; run the collision guard. D1 is closed (existing environment has no VNet): keep the private network | none beyond sign-in | collector directory, `MANIFEST.json` | OC 2; section 1 |
| R2 | Budget CA$150/month, alerts at CA$100 and CA$125 (alerts only, not a cap) | **founder** (billing change) | portal screenshot | OC 0 |
| R3 | **Vercel isolation:** create `vercel-production` at the deployed SHA, set Production Branch, verify a docs-only merge makes only a Preview | **founder** | dashboard screenshot | section 2 |
| R4 | Merge #58 then #59; confirm CI on the merged `master` SHA (this is the deployment commit) | **founder** (names Vercel per AGENTS.md section 20) | merged SHA | section 3 |
| R5 | Entra authentication on the existing PostgreSQL server (password auth stays); confirm restart behaviour first | **founder** (names the server) | `E6` re-capture | OC 3 |
| R6 | Private network: what-if, `check-cleanstart-whatif --component network`, human review, apply; read the new default domain (`publicOrigin`) | **founder** | guard output, domain | OC 5 |
| R7 | **Entra External ID** app registration (redirect `<publicOrigin>/auth/callback`), certificate, three Key Vault secrets (you already hold Secrets Officer per E8; no role change); complete the profile (`publicOrigin`, `oidcIssuer`, `oidcClientId`) | **founder** | issuer, client ID (no secrets) | OC 6 |
| R8 | Build the web and worker images by digest (build only, no deploy) | **founder** (dispatch) | digests | OC 7; section 6 S1 |
| R9 | Web: what-if, guard, apply with `minReplicas=0`; `/api/healthz` 200 | **founder** (environment + digest) | guard output, revision | OC 7 |
| R10 | **Worker identity only** (`provisionWorkerIdentity=true`): what-if, `--component worker-identity`, apply; read its principal ID. No job, no schedule | **founder** | guard output, principal ID | OC 4 (4a) |
| R11 | **Database initialization**, `cbc_cleanstart` only: create DB and owner role, map `cbc_app` and `cbc_worker` to the two principal IDs, migrations 001-011, issuer row, then `verify-schema-011.sql` captured with `-o`, then `check-schema-evidence.mjs` (prints the evidence hash), then `verify-live-target.ps1` and `check-live-target-evidence.mjs` (server identity, worker/web principal mapping, isolation, bound to that hash) | **founder** (names the database) | `schema-011-evidence.json`, hash, `live-target-evidence.json` | OC 8; section 4 |
| R12 | Customer journey **without the worker**: sign-in with new accounts A and B, submit scans, verify truthful pending wording, isolation, 429 | **founder** | responses, screenshots | section 7 (S5, S6, truthful feedback) |
| R13 | **Worker activation** (re-capture the schema evidence within 24 h first): worker what-if with all three flags and `schemaEvidenceSha256`; guard with `--component worker --schema-evidence --live-target-evidence --principal-id` (refused without all three); apply; one run; at most one paid call; caps 96/day, 2,000/month | **founder** (environment + digest; spend ceiling) | guard output, job execution log | OC 4 (stage 9), OC 9 |
| R14 | Customer acceptance: scans reach terminal states, A1-A14 at 375/768/1440 px light and dark, performance (`measure-live-performance.mjs`), Tier 0 ingress-header check, recovery drill, budget-exhaustion wording | **founder** | JSON output, case sheet | section 7 |
| R15 | Cost check after 7 days against the CA$150 budget; scale-to-zero observed | founder | Cost Management export | OC 9 (S8) |
| R16 | Optional later: adopt the governance patch; update `.agents` handoff; retire Vercel when decided | **founder** | n/a | `docs/governance/` |

Rollback at any step: section 8. Not exercised anywhere yet: live Entra, PostgreSQL, Key Vault, ingress header, Web Risk, Vercel.

## 0. Gate before anything else
- [ ] Final release head chosen: SHA `________`; hosted CI `oidc`, `data-plane`, `compiled-iac` all success on exactly that SHA.
- [ ] Independent review recorded for every security-sensitive change after `f829f2a` (Codex on that SHA, or the alternative procedure in `independent-review-procedure.md`); open findings: none.
- [ ] Approvals in hand, in your own words: merge #58 then #59; staging migrations; staging deployment (names image digest); spend cap for provider calls.

## 1. Azure inventory (read-only) — approval: none beyond your own sign-in. THIS IS THE IMMEDIATE STEP.
**Secure authentication (do this yourself; no agent ever receives a credential):**
- Use your own workstation with the Azure CLI (`az version` >= 2.60). Sign in as the founder account with MFA: `az login --tenant <your-tenant-id-or-domain>` (browser) or, on a machine without a browser, `az login --use-device-code` and enter the code only at `https://microsoft.com/devicelogin` on a device you control.
- Never paste passwords, one-time codes, device codes, access tokens, Key Vault values, connection strings or certificates into chat, tickets or files in the repository. The commands below are read-only and print none of those.
- Pick the subscription explicitly: `az account list -o table`, then `az account set --subscription <name-or-id>`.
- When finished: `az logout`. Output stays in a local folder that is git-ignored (`cbc-inventory*/`); delete it when no longer needed.
- Sharing results with the agent is optional and limited to the non-secret files named in "What to send" below.

**Commands (one script, show/list only; guarded by `test-inventory-readonly.mjs`):**
```bash
az account show -o table                       # confirm the right tenant/subscription before anything else
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\azure-hosting\inventory-readonly.ps1   # Windows; or: bash scripts/azure-hosting/inventory-readonly.sh
```
Each line prints `ok <name>` or `FAIL <name> (see <dir>/<name>.err)`. A `FAIL` with an authorization error means your account lacks Reader on that scope: stop and fix access (do not use a broader role than Reader for this step). Then add **E9 (cost)** in the Portal: Cost Management -> Cost analysis -> month to date, grouped by resource; save a screenshot or CSV locally.

**Expected results (any difference is a stop, not a guess):**
| File | Expect |
| --- | --- |
| `E1-account.json` | `state: "Enabled"`, `tenantId` and `id` (subscription) are the ones you intend; user is your founder account |
| `E2-resources.json` | the 8 protected resources, exact names/types: `ca-cbc-web-stg-cc-001` (containerApps), `cae-cbc-prod-cc-001` (managedEnvironments), `crcbcprodcc001` (registries), `kv-cbc-prod-cc-001` (vaults), `pg-cbc-prod-cc-001` (flexibleServers), `id-cbc-web-cc-001` and `id-cbc-deploy-cc-001` (userAssignedIdentities), `log-cbc-prod-cc-001` (workspaces). **None** of the proposed new names (`id-cbc-azweb-cc-001`, `ca-cbc-azweb-cc-001`, `id-cbc-azworker-cc-001`, `caj-cbc-urlworker-cc-001`, `vnet-cbc-azweb-cc-001`, `cae-cbc-azweb-cc-001`, `pe-cbc-pg-cc-001`) |
| `E3-environment.json` | `{"domain": "<random>.canadacentral.azurecontainerapps.io", "state": "Succeeded"}`; keep the domain: it fixes the public origin of the *existing* environment (the new web app lives in the NEW environment created at S2a, whose domain is known only after that stage) |
| `E4-kv-rbac.json` | `true` (RBAC authorization). `false` = stop: the per-secret role assignments in the IaC would not apply |
| `E5-kv-secret-names.json` | names only. Expect `cbc-shared-google-web-risk-api-key` if the Web Risk key exists; the three `cbc-azweb-oidc-*` secrets are **absent** until stage 5 |
| `E6-postgres.json` | `{"v": "16", "auth": {"activeDirectoryAuth": "Enabled", ...}, "state": "Ready", "sku": "<sku>"}`. Entra auth `Disabled` = stop |
| `E7-databases.json` | system databases plus existing ones; **`cbc_cleanstart` must be absent** |
| `E8-kv-roles.json` | review every vault-wide assignment (the template cannot revoke them); note any that include the legacy web identity |
| `E10-deployments.json` | only deployments you recognise; `Succeeded` states |
| `E11-containerapps.json` | the legacy staging app only (`ca-cbc-web-stg-cc-001`) |
| `E12-jobs.json` | empty list `[]` (no worker job yet) |

**What to send (optional):** E1 (tenant/subscription IDs are identifiers, not secrets, and the profile needs them), E2, E3, E4, E5, E6, E7, E10-E12, and your decision on any E8 finding. Not E9 unless you want a cost review. The agent then fills `infra/azure/cleanstart/cutover-profile.json` and runs, offline, `check-deployment-name-collisions.mjs` and `check-cleanstart-whatif.mjs`. It cannot verify anything it was not sent; missing files are reported "not exercised".
- [ ] All expectations above met, or each deviation explained and approved by you.
- [ ] **Entra auth on the server** (inventory 2026-11-29 found it Disabled): see `inventory-reconciliation-20261129.md` S3b, founder-run, before section 4.
- [ ] Network prerequisites N1-N7 from `gate-008e-private-network.md` captured (read-only).
- [ ] `cutover-profile.json` REQUIRED fields filled; collision and what-if guards pass.

> Exact ordered commands for stages after the inventory (Entra on the server, network, Key Vault secrets, web, database, worker) and the open blockers: `ordered-commands-20261129.md`.

> **Live run 2026-11-30:** results and the N3 fix are in `inventory-live-results-20261130.md`; re-run the collector once to regenerate the evidence.
>
> **Windows collector (no bash needed):** `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\azure-hosting\inventory-readonly.ps1` (or `pwsh`). It uses your existing `az login`, runs only show/list calls, refuses to write inside the repository, and writes E1-E8, E10-E12, N1-N6, `inventory.json`, `planned.json`, `profile-values.json` and a hashed `MANIFEST.json` to `%USERPROFILE%\cbc-inventory-<UTC>`. Then run `node scripts\azure-data\check-deployment-name-collisions.mjs <dir>\planned.json <dir>\inventory.json`. E9 (cost) and N7 (pricing) stay manual.

## 2. Vercel release isolation — approval: founder (dashboard change; merge statement)
- [ ] Create `vercel-production` at the currently deployed production SHA (`git push origin <sha>:refs/heads/vercel-production`, new branch, no force).
- [ ] Vercel -> Settings -> Git -> Production Branch = `vercel-production`.
- [ ] Verify: a docs-only merge to `master` creates a **Preview** only; Production still shows the old SHA. (Alternative R3/R5 in `release-path-exact-changes.md`.)

## 3. Merge — approval: "I approve merging PR #58, then PR #59 ..." (name Vercel per section 20)
- [ ] Mark #58 ready, merge; mark #59 ready, merge (expect a trivial conflict or no-op on the PG pool copy).
- [ ] Confirm CI on the merged `master` SHA; this SHA is the deployment commit `________`.

## 4. Database initialization — approval: founder-run, clean-start `cbc_cleanstart` only (never any existing database)
Reference: `gate-008d-cutover-readiness.md` section 5.
- [ ] Create database `cbc_cleanstart`; owner role (NOLOGIN) granted to the Entra admin for the session.
- [ ] Create Entra-mapped principals `cbc_app` and `cbc_worker` **before** migrations (`pgaadauth_create_principal_with_oid`), then NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS (`cbc_worker` also NOINHERIT).
- [ ] Apply migrations **001 -> 011 in order** as the owner, one transaction each. (011 briefly blocks writes to `scans`; the database is empty, so this is immaterial.)
- [ ] Insert the Entra issuer into `trusted_identity_issuers`.
- [ ] **Prerequisite gate (mandatory, blocks stage 6):** `psql "<owner connection>" -X -q -v ON_ERROR_STOP=1 -At -o schema-011-evidence.json -f scripts/azure-data/verify-schema-011.sql`, then `node scripts/azure-data/check-schema-evidence.mjs --evidence schema-011-evidence.json` must print `schema evidence accepted` (its hash is the worker's `schemaEvidenceSha256`). Any exception or refusal = stop. The worker also refuses to claim on a schema without 011, and the web returns 503 on every submission, so skipping this step cannot silently run an unprotected system.
- [ ] Run the preflight (`azure-runtime-preflight.mjs` live variant is a separate approved change; until then the SQL above plus the role checks in 008D section 5 are the evidence).

## 5. Entra External ID — approval: founder (Entra changes; Key Vault secret creation)
Reference: 008D section 4.
- [ ] App registration (confidential client); redirect URI exactly `<publicOrigin>/auth/callback` (publicOrigin from E3 after the network stage).
- [ ] X.509 certificate: public part uploaded to the app; PEM private key and certificate stored in Key Vault as `cbc-azweb-oidc-client-key` / `cbc-azweb-oidc-client-cert` (base64); `cbc-azweb-oidc-state-keys` = `k1:<32 random bytes base64url>`. Values never in the repo, chat or this checklist.
- [ ] Sign-up/sign-in user flow enabled; two new test accounts (A, B) planned.

## 6. Controlled deployment — approval per stage, naming the environment and image digest
- [ ] S1 build image by digest through `azure-deploy.yml` (build only; `environment=staging`, `image_flavor=azure-native`, `commit=<merged SHA>`); record the digest.
- [ ] S2a/S2 what-if (network, web) accepted by the guard **and** a human.
- [ ] S3 apply web (`minReplicas` 0 -> 1 for the test); revision ready; `/api/healthz` 200; legacy app unchanged.
- [ ] **S6c worker identity first** (Gate 008F): apply the identity-only stage (`provisionWorkerIdentity=true`) before database initialization; see `ordered-commands-20261129.md` section 4. The job needs `schemaPrerequisitesVerified=true` as well as the two earlier opt-ins.
- [ ] S7 worker what-if, apply, schedule enabled only after S5/S6 pass. **Founder decision first** (`worker-execution-model-evaluation.md`): cron `*/15` (profile) cannot meet the verdict-delivery target; recommended `*/5`. The profile and Bicep now declare `*/5 * * * *` and the provider caps (96/day, 2000/month) as `CBC_WORKER_PROVIDER_*` env; the guard checks them. Approving S7 approves that spend ceiling. Batch and concurrency stay at defaults (1/1).

## 7. Acceptance (evidence kept locally; any failure stops the release)
- [ ] S5 real sign-in A and B; cookie `__Host-cbc-session`; logout revokes (cookie cleared, `revoked_at` set, replay 401).
- [ ] S6 scans, tenant isolation, 11 rapid submissions -> 429 with Retry-After.
- [ ] **Truthful feedback:** with the worker schedule disabled, a submitted scan shows "Checking…" then, after 90 s, "Still waiting in the queue ... has not been assessed ... do not treat it as safe"; after the polling window the "not complete ... NOT been assessed" message; never "safe"/"no threat". With the daily budget cap temporarily 0 the same wording appears, the scan stays pending with 0 provider calls, and after 3,600 s it becomes "Check unavailable ... no safety assessment was completed". Re-enable the schedule and confirm the queued scan completes.
- [ ] **Performance** (Playwright is not a repository dependency: install it outside the repo and set `CBC_PERF_PLAYWRIGHT_PATH="$(npm root -g)/playwright"`, or the page-load part is skipped and you record Lighthouse/DevTools numbers instead. `CBC_PERF_SESSION_COOKIE=<value from your signed-in browser> node scripts/azure-hosting/measure-live-performance.mjs --origin <staging origin> --runs 5 --allow-provider-calls`; up to 5 real scans, each possibly one paid Web Risk call): targets page TTFB p95 <= 800 ms, LCP p95 <= 2.5 s, auth start p95 <= 500 ms, session p95 <= 500 ms, submission p95 <= 1 s, verdict delivery p95 <= cron interval + 60 s (360 s at `*/5`); every scan reaches a terminal state. Also time the interactive Entra sign-in with a stopwatch (click -> signed-in dashboard) and record it. Save the JSON output (it contains no cookie value).
- [ ] S6b Tier 0 ingress-header verification (`tier0-auth-abuse-protection.md`) before enabling per-client limiting (separate IaC approval).
- [ ] Customer-journey cases A1–A14 (`customer-acceptance-plan.md`) at 375/768/1440 px, light and dark.
- [ ] S7b recovery drill (stop a run mid-scan; the lease lapses; the scan is retried and completed once).
- [ ] S8 after 7 days: cost matches the estimate; scale-to-zero observed.

## 8. Rollback (see `release-manifest.md` section 5)
Web: previous revision or `minReplicas` 0. Worker: disable schedule, previous image. Database 011: schedule off, previous images, `infra/db/rollback/011_scan_expiry_fairness_budget_down.sql`. Clean-start DB before users: drop and recreate. Source: revert via a founder merge. Vercel: re-point Production Branch.
