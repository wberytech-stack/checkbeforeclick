# Gate 020B: authorization record for the Entra sign-in app (docs only)

**Goal.** Add a second authorization record under AGENTS.md section 20A, `docs/authorizations/2026-12-16-entra-signin-app.md`, so the agent session on the founder's PC may create and configure the staging Entra External ID sign-in app (step 3 of the staging plan), while the private key and every Key Vault secret value stay with the founder.

**Requested by.** The founder, 2026-12-16 ("Draft a wider note").

**Changed files.** `docs/authorizations/2026-12-16-entra-signin-app.md` (new), this document, and the action log of `docs/gates/gate-020a-azure-operating-authorization.md` (step 4 image builds). No code, workflow, dependency or infrastructure change, and no change to AGENTS.md or to the first record.

**Why the secrets stay with the founder.** Section 20A item 4 keeps reading, creating or rotating Key Vault secret values founder-only whatever a record says, so no record can delegate them.

**Effect of merging.** Docs only. On 2026-12-16 Vercel built merge commit `97b7104` as a Preview deployment, not Production.

**Action log.** (filled per section 20A item 5; empty at adoption)

Tenant scope: the founder's comment on PR #68 (issue comment `7772568471`, 2026-12-16T13:36:59Z) names External ID tenant `af19f0c2-1c22-44d5-8b17-4b5f6af16b05` and the production resource group `rg-cbc-prod-canadacentral-001`. The comment was posted after the PR was merged (2026-12-16T10:41:10Z). The founder decided to proceed on that basis. Credential: the founder's own `az` sign-in to that tenant on the founder's PC, ended with `az logout`. No secret values appear below.

| Date | Action (record item) | Command and target | Result |
| --- | --- | --- | --- |
| 2026-12-16 | Pre-check (item 1) | `az account show` | Tenant `af19f0c2-1c22-44d5-8b17-4b5f6af16b05`, user sign-in |
| 2026-12-16 | Pre-check (item 1) | `az ad app list --display-name cbc-azweb-staging` | `[]` (app did not exist) |
| 2026-12-16 | Create app (item 2) | `az ad app create --display-name cbc-azweb-staging --sign-in-audience AzureADMyOrg --web-redirect-uris https://ca-cbc-azweb-cc-001.jollyforest-b640f652.canadacentral.azurecontainerapps.io/auth/callback` | Created. appId (client ID) `a92a9678-07a2-427e-8c42-21c1b82445cc`, object ID `eebeb16e-e8ab-4aa3-9470-487c7fb22afe`; single-tenant; one redirect URI; no password credentials |
| 2026-12-16 | Create service principal (item 2) | `az ad sp create --id a92a9678-07a2-427e-8c42-21c1b82445cc` | Created. Service principal ID `88f50eef-852b-4c11-a99f-de92d5b780f6` |
| 2026-12-16 | Look up scopes (item 1) | `az ad sp show --id 00000003-0000-0000-c000-000000000000` (Microsoft Graph), delegated scopes | openid `37f7f235-527c-4136-accd-4a02d197296e`, offline_access `7427e0e9-2fba-42fe-b0c0-848c9e6a8182`, profile `14dad69e-099b-42c9-810b-d002981feec1`, email `64a6cdd6-aab1-4aaf-94b8-3cc8405e90d0` |
| 2026-12-16 | Request permissions (item 3) | `az ad app permission add --id a92a9678-… --api 00000003-0000-0000-c000-000000000000 --api-permissions <the four IDs>=Scope` | Exit 0. `requiredResourceAccess` read back as exactly the four Graph scopes |
| 2026-12-16 | Admin consent (item 3) | `az ad app permission admin-consent --id a92a9678-…` | Exit 0. Graph `oauth2PermissionGrants` for the service principal: `AllPrincipals`, scope `openid offline_access profile email` (visible on the second read, about 20 s later) |
| 2026-12-16 | Create user flow (item 4) | Graph `POST /v1.0/identity/authenticationEventsFlows` (`externalUsersSelfServiceSignUpEventsFlow`, `EmailPassword-OAUTH`, `isSignUpAllowed: true`, email attribute) | Created `cbc-azweb-staging-signup-signin`, ID `e600a99f-d213-40e3-b48a-2be38769bcb1` |
| 2026-12-16 | Attach app to flow (item 4) | Graph `POST …/authenticationEventsFlows/e600a99f-…/conditions/applications/includeApplications` with appId `a92a9678-…` | Attached |
| 2026-12-16 | Upload public certificate (item 5) | Checked that `%USERPROFILE%\cbc-oidc-cert.pem` held one certificate block and no private key, without printing it; then `az ad app credential reset --id a92a9678-… --cert "@%USERPROFILE%\cbc-oidc-cert.pem" --append` | Exit 0. Key credential `AsymmetricX509Cert`, usage Verify, keyId `55eab82a-5e14-4e63-9e7c-7a74555a3b5a`, thumbprint `EE7E91684BF52B42071ACFA5224DE8DBE7A74E2A`, valid 2026-12-16T13:39:43Z to 2027-12-16T13:15:51Z. No password credential created (`passwordCredentials: []`) |
| 2026-12-16 | Post-check (item 6) | `az ad app show`, `az ad app permission list` | Redirect URI, single-tenant audience, four Graph scopes, one certificate (thumbprint above), no password credentials, implicit grant off |
| 2026-12-16 | Post-check (item 6) | Graph `GET /v1.0/identity/authenticationEventsFlows/e600a99f-…` | Sign-up allowed; identity provider `EmailPassword-OAUTH`; includes appId `a92a9678-…` |
| 2026-12-16 | Post-check (item 6) | HTTPS GET `https://checkbeforeclick.ciamlogin.com/af19f0c2-1c22-44d5-8b17-4b5f6af16b05/v2.0/.well-known/openid-configuration` | Issuer `https://af19f0c2-1c22-44d5-8b17-4b5f6af16b05.ciamlogin.com/af19f0c2-1c22-44d5-8b17-4b5f6af16b05/v2.0`; authorize, token and keys endpoints under `https://checkbeforeclick.ciamlogin.com/af19f0c2-1c22-44d5-8b17-4b5f6af16b05/` |
| 2026-12-16 | End of session | `az logout` | Exit 0; `az account show` then required `az login` |

Not done under this record: no client secret, no Key Vault access, no deployment, no database change, no role assignment, no deletion and no other tenant setting. The founder's secret folder was not opened. Not yet exercised: the record's optional HTTPS GET of `/api/healthz`, which waits for the founder's deployment.
