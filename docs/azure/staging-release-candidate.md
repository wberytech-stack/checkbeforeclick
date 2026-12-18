# Azure staging release candidate: deployment, cost, rollback and acceptance (draft)

Prepared on PR #59 (gate 008B). Built from repository evidence only. This document performs nothing.

## 0. Access versus authorization (kept separate)

| Question | Answer |
| --- | --- |
| Does the agent have an authenticated Azure or Entra session? | **No.** The agent workspace has no `az` login, no Entra access and no Key Vault access. Nothing below was observed live. |
| Is Azure work authorized in principle? | Yes, per the founder's scoped authorization (provisioning/configuration, Entra application and certificate, designated clean-start PostgreSQL initialization of 2026-11-02), subject to authenticated target verification and safeguards. |
| What still binds the agent? | AGENTS.md sections 8 and 20 (hard rules, precedence level 1): agents never connect to or act on Azure, Entra or Key Vault and never deploy; they author IaC, workflows and runbooks. Only the founder, as human operator, or a founder-approved IaC apply acts. A change to this needs a founder-amended constitution (section 19). |
| Consequence | Every command below is written to be pasted by the operator (or run by an approved apply). The agent verifies the *outputs* offline (`check-cleanstart-whatif.mjs`, `check-deployment-name-collisions.mjs`), not the cloud. This is a division of labour, not a request for new permission for each item. Staging deployment, staging database changes and paid Web Risk calls stay subject to their scoped approvals. |

## 1. The candidate

| Item | Value |
| --- | --- |
| Source | PR #59, branch `gate-008b-azure-oidc-foundation`. Final SHA to be recorded here when Codex is clean and CI is green (at time of writing: `46d5fb6`, CI green up to `f829f2a`). |
| Image | `Dockerfile.azure-web`, repository `cbc-azure-web` in `crcbcprodcc001.azurecr.io`, flavor `azure-native` (no Supabase, no Inngest, no secrets). |
| Image identifier | **Does not exist yet.** An immutable digest is produced only when the approved workflow builds and pushes to ACR (stage S1). The sandbox image `cbc-azure-web:ci` is a CI test artifact and not a deployable identifier. |
| Deploy path | `.github/workflows/azure-deploy.yml`, `workflow_dispatch`, inputs `environment=staging`, `image_flavor=azure-native`, `commit=<40-hex SHA>`. |
| **Blocker for that path** | The workflow refuses any commit that is not reachable from `origin/master` (step "Require the commit to be on origin/master"). PRs #58 and #59 are open drafts. So the candidate cannot be deployed until they are merged. Merging is founder-only, and per AGENTS.md section 20 a merge to `master` is also a Vercel production deployment, so the approval must acknowledge that. There is no agent-side workaround and none should be sought. |
| Also required | Repository variable `CBC_AZURE_DEPLOY_ENABLED=enabled` and the protected `azure-staging` environment with the founder as reviewer (both founder-only). |

## 2. Target resources (reconciled from the repository, not from Azure)

Source of truth: `infra/azure/cleanstart/cutover-profile.json`; analysis in `gate-008d-cutover-readiness.md` and `gate-008e-private-network.md`. Existing-resource evidence is founder screenshots (2026-11-05) and founder-run read-only output recorded on PR #59 on 2026-11-15 (S0b, N1-N6, `Microsoft.Network` registered). It is **not** authenticated evidence for this agent.

| Resource | Name | Action |
| --- | --- | --- |
| Resource group, registry, Key Vault, Log Analytics, PostgreSQL server | `rg-cbc-prod-canadacentral-001`, `crcbcprodcc001`, `kv-cbc-prod-cc-001`, `log-cbc-prod-cc-001`, `pg-cbc-prod-cc-001` | reuse, no duplicates |
| Legacy staging app and identities | `ca-cbc-web-stg-cc-001`, `id-cbc-web-cc-001`, `id-cbc-deploy-cc-001`, env `cae-cbc-prod-cc-001` | untouched, protected |
| Network (008E) | `vnet-cbc-azweb-cc-001` 10.80.0.0/24, `pe-cbc-pg-cc-001`, private DNS, **new** env `cae-cbc-azweb-cc-001` | create (the existing server is public-only and cannot be reached from Container Apps; opening it to all Azure services was rejected) |
| Web | `id-cbc-azweb-cc-001`, `ca-cbc-azweb-cc-001`, `minReplicas` 0 | create |
| Worker | `id-cbc-azworker-cc-001`, `caj-cbc-urlworker-cc-001`, cron `*/15 * * * *` | create (after S6) |
| Database | `cbc_cleanstart` on the existing server, roles `cbc_app`, `cbc_worker` | create (clean start, no legacy migration) |

Still `REQUIRED:` in the profile: subscription ID, tenant ID, `publicOrigin` (known only after the new environment exists), Entra issuer and client ID. The what-if guard refuses real evidence until these are filled.

## 3. Expected cost (estimates; verify with N7 and Cost Management)

| Item | Estimate | Confidence |
| --- | --- | --- |
| Private endpoint, private DNS, VNet | ~US$8-11 per month | estimate / partly unverified |
| Possible managed public IP and load balancer in the new environment | up to ~US$26 per month more | unknown until N7 |
| Web app (Consumption, scale to zero) and worker job | US$0 inside the subscription's monthly free grant (shared with all apps), then per-second usage | estimate |
| Log Analytics | US$0 within the free 5 GB, then ~US$2.30/GB | estimate |
| Existing PostgreSQL server | unchanged (a second database on the same server adds no server charge) | founder to confirm in E9 |
| Google Web Risk | per-lookup pricing and any free allowance **unverified here**. Upper bound from code: 120 lookups per organization per hour; S7 limits the worker to at most one paid call. A dedicated key with a budget alert is recommended (008D decision 2). | unverified |

Total incremental range from 008E: roughly **US$8-11 per month, up to about US$30-37** if the managed public IP and load balancer are billed. These figures come from memory-quality sources in the 008E document and were not independently re-verified for this release.

## 4. Entra External ID procedure (operator; no secret ever in the repo or chat)

1. In the External ID tenant, create or confirm the app registration; platform Web; redirect URI exactly `<publicOrigin>/auth/callback`; supported accounts per the user flow.
2. Create a **sign-up and sign-in user flow** (email + password or social, as chosen) and attach it to the app. Sign-up must be enabled, or new customers cannot register.
3. Generate the client certificate locally (private key stays on the operator machine until stored):
   `openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 365 -keyout cbc-oidc.key -out cbc-oidc.crt -subj "/CN=cbc-azweb-oidc"`
   Upload `cbc-oidc.crt` (public) to the app registration under Certificates. The client authenticates with a PS256 assertion (`azureCallbackRoute`).
4. Store in `kv-cbc-prod-cc-001` (RBAC mode): `cbc-azweb-oidc-state-keys` (`k1:<32 random bytes, base64url>`), `cbc-azweb-oidc-client-key` (base64 of the PEM key), `cbc-azweb-oidc-client-cert` (base64 of the PEM certificate). Delete the local key file afterwards.
5. Record non-secret values in the profile: issuer `https://<tenant>.ciamlogin.com/<tenant-id>/v2.0`, client ID, `publicOrigin`.
6. Rotation and expiry: 365-day certificate, put the renewal date in the calendar; add `k2` to rotate state keys (008D section 4).

## 5. PostgreSQL clean-start initialization (operator, after S2a/S3)

Authoritative steps: `gate-008d-cutover-readiness.md` section 5. Summary, in order, nothing before the network stage is applied:
1. `CREATE DATABASE cbc_cleanstart` (never touch other databases).
2. Dedicated owner role (NOLOGIN) granted to the Entra admin for the session.
3. Entra-mapped runtime roles **before** any migration: `pgaadauth_create_principal_with_oid('cbc_app', <web identity principalId>, 'service', false, false)` and the same for `cbc_worker`; then `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` (`NOINHERIT` for the worker).
4. Apply migrations `001` to `010` in order as the owner. **No new migration is needed for scan admission control** (it reads existing columns).
5. Insert the issuer row into `trusted_identity_issuers`.
6. Preflight: `azure-runtime-preflight.mjs` currently refuses non-loopback targets, so a live variant is a separate, reviewed change. Until then verify by running the equivalent queries manually and compare to the disposable run (2 roles, no admin or BYPASSRLS, RLS on 14 tables, final function grants).
The same sequence has been exercised end to end on a disposable PostgreSQL 16 cluster (`run-disposable-db.sh`, 183 PASS lines, including the real-database admission test).

## 6. Rollback

| Situation | Action |
| --- | --- |
| Bad web revision | Container Apps: activate the previous revision, or set `minReplicas` 0 and deactivate. The legacy app is untouched throughout. |
| Failed or unwanted deployment before any user | Delete only the new web app, identity and (if created) job; `DROP DATABASE cbc_cleanstart` and drop `cbc_app` and `cbc_worker`; other databases and the server are never touched. |
| Network stage problem | Remove the new private endpoint and new environment; the existing server and environment were never modified. |
| After users exist | Server point-in-time restore under a separately approved runbook; confirm the retention window from E6 first. |
| Secrets exposure suspicion | Rotate per section 4 step 6 and revoke sessions (`app_revoke_auth_session` for affected users). |
Every rollback is founder/operator-run.

## 7. Acceptance sequence

Order, each stage separately approved and stop-on-failure (from 008D section 6): S0 capture E1-E10, S0b network prerequisites, S2a network what-if and apply, S1 build by digest, S2 web what-if, S3 web apply, S4 database steps 1-6, S5 sign-in with new accounts A and B, S6 scan, evidence and isolation, S7 single worker run (at most one paid call), S8 7-day cost check, S9 cutover.
Then run `docs/azure/customer-acceptance-plan.md` cases A1-A14, plus:
- **A15** one user submits 11 URLs within a minute: the 11th returns 429 with `Retry-After`, no extra row; another user in a different organization is unaffected.

## 8. What is not covered and remaining risks

- Live Entra, PostgreSQL, Key Vault and Container Apps behaviour: not exercised by any agent.
- No per-IP or edge rate limiting for unauthenticated routes (sign-in start/callback, health): needs an infrastructure decision (Container Apps has no built-in per-IP limiter; Front Door/WAF is on the out-of-scope list and costly). Application-level admission protects the authenticated scan path only.
- Web Risk spend has per-tenant limits but no global budget cap; use a dedicated key with a budget alert.
- Accessibility: automated axe audit and keyboard checks only; no assistive-technology testing.
- Legacy master still has no login rate limiter (PR #55 unmerged), which matters only for the legacy path.
