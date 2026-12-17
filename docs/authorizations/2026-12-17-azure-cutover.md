# Azure operating authorization record: S9 cutover preparation (AGENTS.md section 20A)

This record takes effect only when the founder merges the pull request that adds it. An agent never edits it once merged (section 20A item 5).

**Before merging, the founder replaces both `FOUNDER TO SET` placeholders below.** A record with a placeholder is incomplete under section 20A item 1, and an agent treats it as not in effect.

`infra/azure/cleanstart/cutover-profile.json` and `scripts/azure-data/`, named below, exist only on `gate-008b-azure-oidc-foundation` (PR #59) until that PR merges. Until then, they mean the versions on that branch.

It replaces `docs/authorizations/2026-12-16-azure-staging.md` (record 1) from the date it takes effect. Record 1 permits nothing after that date, or after its own expiry of 2026-12-30, whichever comes first.

| Field | Value |
| --- | --- |
| Subscription | `62396a6e-7161-417b-b731-c2a51fed34d4` |
| Tenant | `c1ee93a7-7bcb-4268-a528-cec5cf08b46d` |
| Resource group | `rg-cbc-prod-canadacentral-001`. **This resource group is production** (section 20A item 7). It holds the production PostgreSQL server, the legacy staging app, and the web app and worker job intended for `checkbeforeclick.com`. The founder's merge approval for this record must state that it includes production |
| Valid from / expires | The date the founder merges this record / **FOUNDER TO SET** (at most 30 days after that date, end of day, America/Toronto) |
| Credential and operator | The founder's own Azure CLI sign-in on the founder's PC, started by the founder and ended with `az logout` when each session's work ends. Never printed, copied or stored by the agent. This sign-in holds the founder's Owner role, broader than least privilege; the action list below is the limit. Human operator: the founder |
| Maximum new monthly spend | **FOUNDER TO SET** (CA$ per month above the baseline in record 1). It must cover the running worker's paid Google Web Risk calls, which are capped by the job at 96 a day and 2,000 a month (founder decision 2026-12-17, Gate 020A log), and any `minReplicas` 1 cost if chosen at cutover |

## Permitted actions (enumerated; nothing else)

1. Read-only `show` and `list` calls on the subscription and this resource group, including cost and usage queries (`az consumption usage list`, Cost Management queries), and `what-if` calls. The offline guard scripts under `scripts/azure-data/` and `scripts/azure-hosting/` may be run against their output.
2. Read-only Log Analytics queries on `log-cbc-prod-cc-001`, limited to the worker job's `azure_url_worker_batch` and "Azure URL worker unavailable" lines, and the web app's request status lines. Installing CLI extensions is not included.
3. Building the web and worker images from a commit **on `master`** into `crcbcprodcc001` with `az acr build` (repositories `cbc-azure-web` and `cbc-azure-worker` only). Building is not deploying.
4. Binding the custom domain `checkbeforeclick.com` (and `www.checkbeforeclick.com`, if the founder names it) to `ca-cbc-azweb-cc-001`, with its managed certificate. This is allowed **only** through a template change merged to `master`, and only after its what-if passes the cutover guard and the founder has seen the diff (section 20A item 3). If that deployment would also change the app's revision, origin or scale, it is a deployment and is founder-only (section 20).
5. Read-only post-checks after any founder-run step, including HTTPS requests to the public origins.

## Not permitted by this record (still founder-only, section 20A item 4 and section 9)

- Any deployment, new revision, restart, scaling or traffic change of any Container App or job, including the `publicOrigin` and `minReplicas` change at cutover and any change to the worker job.
- DNS records for project domains.
- Entra or External ID changes, including redirect URIs.
- Creating, reading or rotating Key Vault secret values.
- Role assignments.
- Deleting or recreating any resource.
- Any change to the protected resources listed in `infra/azure/cleanstart/cutover-profile.json`.
- Any connection to the PostgreSQL server or any database.
- Firewall rule changes.
- Merging or marking PRs ready.
- Raising the worker's paid-call caps or batch size.
- Any action on Vercel or Supabase.

## Logging

Each action is recorded in the gate document of the gate that runs it, with command, target and result, and without secret values (section 20A item 5).
