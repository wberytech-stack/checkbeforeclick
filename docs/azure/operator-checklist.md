# Operator checklist: inventory to controlled deployment (single document, DRAFT)

For the founder or an approved operator. No agent has Azure, Entra, Vercel or GitHub-settings access. Tick each box, keep evidence locally, **stop at the first failure**.
Each stage names its approval; none is implied by this document (AGENTS.md 3, 6.3, 8, 9, 20). Reference detail: `release-manifest.md`, `live-acceptance-sequence.md`,
`gate-008d-cutover-readiness.md`, `gate-008e-private-network.md`, `release-path-exact-changes.md`, `tier0-auth-abuse-protection.md`.

## 0. Gate before anything else
- [ ] Final release head chosen: SHA `________`; hosted CI `oidc`, `data-plane`, `compiled-iac` all success on exactly that SHA.
- [ ] Independent review recorded for every security-sensitive change after `f829f2a` (Codex on that SHA, or the alternative procedure in `independent-review-procedure.md`); open findings: none.
- [ ] Approvals in hand, in your own words: merge #58 then #59; staging migrations; staging deployment (names image digest); spend cap for provider calls.

## 1. Azure inventory (read-only) — approval: none beyond your own sign-in
- [ ] `az login`; `az account set` to the intended subscription.
- [ ] `bash scripts/azure-hosting/inventory-readonly.sh ./cbc-inventory-<date>` (show/list only; output is git-ignored). Add E9 cost from Cost Management.
- [ ] Accept: subscription/tenant match `cutover-profile.json`; the 8 protected resources exist unchanged; Key Vault RBAC mode; PostgreSQL 16 with Entra auth; `cbc_cleanstart` absent; no unknown deployments; no pre-existing duplicate DNS zone/address overlap (008E N1–N7).
- [ ] Fill `cutover-profile.json` REQUIRED fields; run `check-deployment-name-collisions.mjs` and `check-cleanstart-whatif.mjs` offline.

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
- [ ] **Prerequisite gate (mandatory, blocks stage 6):** `psql "<owner connection>" -v ON_ERROR_STOP=1 -f scripts/azure-data/verify-schema-011.sql` prints `migration 011 prerequisite satisfied`. Any exception = stop. The worker also refuses to claim on a schema without 011, and the web returns 503 on every submission, so skipping this step cannot silently run an unprotected system.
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
- [ ] S7 worker what-if, apply, schedule enabled only after S5/S6 pass; defaults for the new env vars (not set in IaC): batch 1, concurrency 1, budget 300/day and 5,000/month.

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
