# Azure operating authorization record: staging bring-up (AGENTS.md section 20A)

This record takes effect only when the founder merges the pull request that adds it. An agent never edits it (section 20A item 5).

| Field | Value |
| --- | --- |
| Subscription | `62396a6e-7161-417b-b731-c2a51fed34d4` |
| Tenant | `c1ee93a7-7bcb-4268-a528-cec5cf08b46d` |
| Resource group | `rg-cbc-prod-canadacentral-001`. **This resource group is production** (section 20A item 7): it also holds the production PostgreSQL server and the legacy staging app. |
| Valid from / expires | 2026-12-16 / **2026-12-30** (end of day, America/Toronto) |
| Credential and operator | The founder's own Azure CLI sign-in on the founder's PC, started by the founder and ended with `az logout` when each session's work ends. Never printed, copied or stored by the agent. Note: this sign-in holds the founder's Owner role, broader than least privilege; the action list below is the limit. |
| Maximum new monthly spend | **CA$55 per month** above the recorded baseline (about CA$88), consistent with the CA$11-52 estimate in `docs/azure/ordered-commands-20261129.md` section 0. Paid Web Risk calls: none. |

## Permitted actions (enumerated; nothing else)
1. Read-only `show`, `list` and `what-if` calls on the subscription and this resource group, and the offline guard scripts under `scripts/azure-data/` and `scripts/azure-hosting/` run against their output.
2. Building the web and worker images from a commit on `gate-008b-azure-oidc-foundation` into `crcbcprodcc001` with `az acr build` (repositories `cbc-azure-web` and `cbc-azure-worker` only). Building is not deploying.
3. Applying `infra/azure/hosting/azure-url-worker-job.bicep` with `provisionWorkerIdentity=true` and the job **disabled** (identity only, Gate 008F), after its what-if passes `check-cleanstart-whatif.mjs --component worker-identity`.
4. Read-only post-checks after any founder-run step.

## Not permitted by this record (still founder-only, section 20A item 4 and section 9)
Any deployment, new revision, restart, scaling or traffic change of any Container App or job (including the new `ca-cbc-azweb-cc-001` web app and the worker schedule); creating, reading or rotating Key Vault secret values; role assignments; Entra app registrations; deleting or recreating any resource; any change to the 8 protected resources listed in `infra/azure/cleanstart/cutover-profile.json`; any connection to the PostgreSQL server or any database, including `cbc_cleanstart`; DNS for project domains; merging or marking PRs ready; paid Web Risk calls.

## Logging
Each action is recorded in `docs/gates/gate-020a-azure-operating-authorization.md` with command, target and result, without secret values.
