# Live inventory results, collector run 2026-11-30 (evidence on the founder's computer; identifiers only here)

Collector run `cbc-inventory-20261130T013111Z`: 18 of 19 evidence calls passed. N3 failed because the installed Azure CLI requires `-g` for `network vnet list`. Fixed: `N3-vnets` now passes `-g`; `N3-vnets-all` lists virtual network names subscription-wide with `resource list --resource-type`; N6 is projected to `registrationState` (the raw provider output was about 550 KB). A regression test and a stricter fake `az` (which refuses `network vnet list` without `-g`, as the real CLI does) now run in CI under `pwsh`. **Re-run the collector to regenerate the hashed evidence** (command in the operator checklist section 1). Until then N3 is **not exercised**.

| Evidence | Result | Consequence |
| --- | --- | --- |
| E1 | subscription `62396a6e-...`, tenant `c1ee93a7-...`, Enabled | `subscriptionId` and `tenantId` filled in `cutover-profile.json` |
| E2 / collision guard | 8 protected resources, exact names; guard: no collisions, 8 planned against 8 inventoried | Passed on real evidence (collector inputs; subscription-wide virtual networks pending the N3 re-run) |
| E3 | existing environment Succeeded, `vnetConfiguration` null | D1 closed; keep the private network |
| E4 | RBAC, soft delete and purge protection on | As expected |
| E5 | `cbc-shared-google-web-risk-api-key` present; no `cbc-azweb-*` secrets yet; legacy Supabase, Inngest and `postgres-prod-admin-password` secrets present | Expected. New identities get single-secret grants only |
| E6 | PG 16 Standard_B2s Ready; Entra auth **Disabled**; password auth Enabled; public access Enabled; no delegated subnet; 7-day backup, no geo-redundancy | Entra step (R5) still required |
| E7 | `azure_maintenance`, `postgres`, `azure_sys`, `cbc_prod`; `cbc_cleanstart` absent | As expected |
| E8 | Founder: Owner (subscription), User Access Administrator (root), Key Vault Secrets Officer (vault). `CBC Staging Deployer` and Reader for the deployer identity on the resource group. One **vault-wide** Key Vault Secrets User for a service principal (`43251c93-...`, probably the legacy web identity) | Founder can apply role assignments and write secrets; no deployer expansion. The vault-wide reader can read every secret, including the database admin password: pre-existing, **not changed here**; review whether the legacy app still needs it |
| E10-E12 | No recent deployments; only the legacy staging app; no jobs | As expected |
| N1, N2, N4, N5, N5b | `postgresqlServer` eligible; public, no subnet; no private DNS zones, endpoint connections or private endpoints (subscription-wide) | Private endpoint path is clear |

## Profile status
Filled: `subscriptionId`, `tenantId`. Still `REQUIRED:` (cannot be known yet): `web.publicOrigin` (after the network stage), `web.oidcIssuer` and `web.oidcClientId` (after Entra External ID setup). The what-if guard keeps refusing real what-if evidence until those three are set.
