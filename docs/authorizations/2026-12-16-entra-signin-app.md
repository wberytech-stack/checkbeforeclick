# Azure operating authorization record: Entra sign-in app for staging (AGENTS.md section 20A)

This record takes effect only when the founder merges the pull request that adds it. It adds to `2026-12-16-azure-staging.md`, which stays in force unchanged. An agent never edits either record (section 20A item 5).

| Field | Value |
| --- | --- |
| Subscription | `62396a6e-7161-417b-b731-c2a51fed34d4` (named for section 20A item 1; this record adds no action on it) |
| Resource group | `rg-cbc-prod-canadacentral-001`, **production** (section 20A item 7). This record adds no action on it. |
| Entra tenant | The Microsoft Entra External ID (customer) tenant whose tenant ID the founder states in his merge approval for this record. No other tenant. |
| Application | One app registration named `cbc-azweb-staging`, for the staging web app `ca-cbc-azweb-cc-001`. |
| Valid from / expires | 2026-12-16 / **2026-12-30** (end of day, America/Toronto), the same window as `2026-12-16-azure-staging.md` |
| Credential and operator | The founder's own Azure CLI sign-in to that tenant (`az login --tenant <id> --allow-no-subscriptions`) on the founder's PC, started by the founder and ended with `az logout` when the work ends. Never printed, copied or stored by the agent. This sign-in holds the founder's administrator role in that tenant, broader than least privilege; the action list below is the limit. |
| Maximum new monthly spend | **None expected** from these actions. The CA$55 per month cap in `2026-12-16-azure-staging.md` remains the combined limit. No paid Web Risk calls. |

## Permitted actions (enumerated; nothing else)
1. Read-only checks in that tenant: show and list the tenant, its app registrations, user flows and consent grants.
2. Create the app registration `cbc-azweb-staging`: single-tenant ("this organizational directory only"), platform Web, redirect URI exactly `https://ca-cbc-azweb-cc-001.jollyforest-b640f652.canadacentral.azurecontainerapps.io/auth/callback`, no client secret, and its service principal.
3. On that app only: request the Microsoft Graph delegated permissions `openid`, `offline_access`, `profile` and `email`, and grant admin consent for those four and no others.
4. Create one sign-up and sign-in user flow (email with password, sign-up enabled) and attach `cbc-azweb-staging` to it.
5. Upload the **public** certificate file `cbc-oidc-cert.pem` that the founder produces (see below) as the app's certificate credential, appended, and read back its thumbprint.
6. Read-only post-checks: show the app, its redirect URI, permissions, certificate thumbprint and user flow; fetch the tenant's public OpenID discovery document at `https://<domain-prefix>.ciamlogin.com/<tenant-id>/v2.0/.well-known/openid-configuration`; after the founder deploys the web app, HTTPS GET of its `/api/healthz` only.

## Not permitted by this record (still founder-only, section 20A items 4 and 6, sections 9 and 11)
Generating, reading, copying, storing or rotating the private key, the state keys or any Key Vault secret value (including the three secrets `cbc-azweb-oidc-client-key`, `cbc-azweb-oidc-client-cert` and `cbc-azweb-oidc-state-keys` in `kv-cbc-prod-cc-001`); opening any file in the founder's secret folder other than the public certificate; creating a client secret; any other app registration, any change to another app, user, group or tenant setting; creating or deleting a tenant; role assignments; any deployment, revision, restart, scaling or traffic change; any database connection or change, including `trusted_identity_issuers`; deleting or recreating any resource; DNS; merging or marking PRs ready.

## The founder's part (not delegated)
The founder runs the certificate and secret block himself: generates the key, certificate and state key outside the repository, stores the three secrets in `kv-cbc-prod-cc-001`, copies only the public certificate to `%USERPROFILE%\cbc-oidc-cert.pem`, and deletes the secret folder. The agent then performs action 5 with that public file only.

## Logging
Each action is recorded in `docs/gates/gate-020b-entra-signin-authorization.md` with command, target and result, without secret values.
