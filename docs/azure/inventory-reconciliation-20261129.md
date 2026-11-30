# Inventory reconciliation against release candidate d561e59 (2026-11-29)

Docs only. Source: the founder's **written summary** of an authenticated PowerShell inventory. **No E-files were supplied**, so every guard that consumes them is **not exercised** (see section 3). Nothing here is applied; every change needs the founder's own approval (AGENTS.md sections 6.3, 8, 20).

## 1. Reconciliation

| # | Finding | Release-candidate expectation | Result | Minimum change (founder-run, not applied) |
| --- | --- | --- | --- | --- |
| 1 | Eight CBC resources present, Canada Central | `protectedExisting` lists 8 | Consistent in count; exact names and types **not verified** (E2 not supplied) | None. Supply E2 for the collision guard |
| 2 | PG 16, Standard_B2s, 32 GB | PG 16 | Consistent. B2s is burstable; adequate for acceptance, capacity under load **unverified** | None |
| 3 | **Entra auth disabled**, password auth enabled | `cbc_app` / `cbc_worker` are Entra-mapped; checklist E6: "Entra auth Disabled = stop" | **BLOCKER for database stage S4.** Web and worker cannot get a token login | Enable Entra auth and set an Entra admin. **Leave password auth enabled** (R2's disable step stays deferred: other `cbc_prod` clients are unknown) |
| 4 | `cbc_prod` must stay untouched; `cbc_cleanstart` absent | Clean-start DB only | Consistent. See the residual in 4a | Create `cbc_cleanstart` while connected to the `postgres` database, never `cbc_prod` |
| 5 | Public networking on; one admin /24 rule | 008E: private endpoint, no firewall change, no "allow Azure services" | Consistent; the server is eligible for a private endpoint (public-access server). N1-N7 not supplied | None for the release. R1 (narrow to /32) stays optional and separate |
| 6 | Key Vault RBAC, soft delete, purge protection | RBAC mode | Consistent. E8 (vault-wide role assignments) not supplied | None |
| 7 | Web Risk secret name exists; validity and billing unverified | `cbc-shared-google-web-risk-api-key` | Name matches the profile. Validity **not exercised** | None. The first provider call is S7, capped at 96/day |
| 8 | ACR Basic, admin disabled | Identity-based `AcrPull` | Consistent: Bicep grants AcrPull to the new identities. No registry change | None |
| 9 | Staging app and environment present | Never modified | Consistent. The new app runs in the **new** environment `cae-cbc-azweb-cc-001` (008E), so this is not a duplicate of the existing one | None. Confirm the 008E choice (section 2, decision D1) |
| 10 | No worker jobs | E12 expects `[]` | Consistent | None |
| 11 | Web and deploy identities exist | Legacy identities stay untouched | Consistent. Bicep creates `id-cbc-azweb-cc-001` and `id-cbc-azworker-cc-001` | None |
| 12 | **CBC Staging Deployer lacks job permissions** | 008E already notes the deployer likely lacks network permissions | Confirmed gap, and a larger one: the IaC also creates identities and role assignments | **Do not expand the role.** The founder applies S2a, S3 and S7 interactively (section 2, D2) |
| 13 | Backups 7 days, no geo-redundancy | Not a release requirement | Residual risk. Acceptable for acceptance with test accounts only | Decision D3 before real customer data |
| 14 | Operating cost | Estimates only | **Not exercised** (pending) | S8 after 7 days |

### 4a. Residual to know about (read-only check, unverified)
Roles are cluster-wide. `cbc_app` and `cbc_worker` will exist on the server that hosts `cbc_prod`. A new database grants CONNECT to PUBLIC by default, so they could connect to `cbc_prod` but hold no object privileges there. Verify read-only with `SELECT datname, datacl FROM pg_database;` and check that no table in `cbc_prod` grants to PUBLIC. Revoking PUBLIC CONNECT on `cbc_prod` would modify it, so it is a separate approval, not part of this plan.

## 2. Exact minimum changes and decisions (all founder-run)

**Order:** S0 evidence, then Entra on the server (new step S3b below), S2a network, S1 image, S2/S3 web, S4 database, Entra app and Key Vault secrets, S5/S6, S7.

**S3b, Entra on the existing server (additive; run before S4).** Verify syntax with `--help` first; this is unverified from the repo.
```
az postgres flexible-server update -g rg-cbc-prod-canadacentral-001 -n pg-cbc-prod-cc-001 --microsoft-entra-auth Enabled
az postgres flexible-server microsoft-entra-admin create -g rg-cbc-prod-canadacentral-001 -s pg-cbc-prod-cc-001 -u <founder UPN> -i <founder objectId> -t User
```
Whether this restarts the server is **unverified**. Check the portal notice before running, and pick a quiet time because `cbc_prod` shares the server. Capture `E6` again; it must show `activeDirectoryAuth: Enabled` and `passwordAuth: Enabled`.

**Connectivity.** No firewall change. New web and worker reach the server through the 008E private endpoint and private DNS zone; the hostname is unchanged. Entra, Key Vault and Web Risk use default outbound.

**Identity.** Bicep creates the two identities and these role assignments only: AcrPull on the registry, and Key Vault Secrets User scoped to each named secret (web: three `cbc-azweb-oidc-*`; worker: the Web Risk secret). No vault-wide grant. The PostgreSQL roles are mapped to those identities' object IDs (`pgaadauth_create_principal_with_oid`) before migrations.

**Decisions**
- **D1:** keep 008E (new private environment, a private-endpoint cost; estimates unverified) or reuse the existing environment and add a firewall rule for its outbound IP (cheaper, but widens server exposure). Recommendation: keep 008E, as already designed and guarded.
- **D2:** apply with the founder's own interactive identity. The deployer role cannot create role assignments, and giving CI `roleAssignments/write` would let a pipeline grant itself access. If automation is wanted later, create a separate scoped role (jobs read/write, no role assignment) after the role assignments are applied once by hand. Not recommended now.
- **D3:** before real customer data, choose a longer backup retention and decide on geo-redundant backup. The option to enable geo-redundancy after server creation is **unverified**.

## 3. Guard status

| Guard | Status |
| --- | --- |
| `test-cleanstart-whatif.mjs` (138), `test-worker-job-iac.mjs` (37 checks, 14 mutations), `test-cleanstart-deployment-contract.mjs`, `test-inventory-readonly.mjs` | **Passed**, offline, at d561e59 |
| `check-deployment-name-collisions.mjs` against real inventory | **Not exercised** (no E2, N3, N4) |
| `check-cleanstart-whatif.mjs` against a real what-if (network, web, worker) | **Not exercised** (no what-if captured; profile incomplete) |
| `--compiled-drift` | Covered by CI `compiled-iac`; not re-run locally (no Bicep CLI) |
| Profile completeness | **6 REQUIRED fields remain** (5 values): `subscriptionId`, `tenantId`, `publicOrigin`, `oidcIssuer`, `oidcClientId`. First two come from E1. `publicOrigin` exists only after S2a. Issuer and client ID come from the Entra stage. The guard refuses real evidence while any remain |

## 4. Still needed from the founder
1. `E1` (subscription and tenant IDs) and `E2`, `E3`-`E7`, `E10`-`E12`, plus `E8` and `N1`-`N7`, so the profile and the collision guard can be completed.
2. Decisions D1-D3.
3. Separate approval to run S3b, then the existing sequence.
