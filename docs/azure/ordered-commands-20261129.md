# Ordered operational commands, release candidate d561e59 (2026-11-29)

Docs only. Every command is **founder-run**; no agent has Azure, Entra, Key Vault or database access (AGENTS.md sections 8, 11, 20). Nothing here is authorization: each stage needs its own approval naming the environment and, for deployments, the image digest. Commands marked *(verify)* use CLI syntax not checkable from this repository; run `--help` first. PowerShell shown; no secret values appear in this file.

## 0. Cost baseline and budget (evidence: founder, November 2026)

| Item | CA$ |
| --- | --- |
| PostgreSQL | 77.01 |
| Container Registry | 6.72 |
| Key Vault | 0.02 |
| Log Analytics | 0.00 |
| **Total (recorded)** | **83.75**, about CA$2.92/day, so roughly CA$88 for a 30-day month |

- No tier changes are proposed. PostgreSQL B2s and registry Basic stay as they are (no demonstrated necessity).
- Release additions are **estimates, unverified** (008E section 6): private endpoint, DNS zone, and possibly platform-managed IP and load balancer for the custom-VNet environment, about US$8-37 (CA$11-52) a month, plus compute beyond the shared free grant. Worst case on these estimates is about CA$140, above the CA$125 alert and inside the CA$150 budget. Treat the alert as the signal to stop and check, not as a failure. The measured figure replaces the estimate at S8.
- Provider spend is capped in IaC (96 scans/day, 2,000/month) but its CA$ cost per call is **unverified**.

**Budget (approval: founder; it only alerts, it never stops spending).** Alerts at CA$100 and CA$125 of CA$150 are 66.7% and 83.3%. In the portal: Cost Management, Budgets, scope = the subscription (or resource group `rg-cbc-prod-canadacentral-001`), monthly, CA$150, alert conditions Actual 66.7% and 83.3% plus Forecasted 100%, recipient = your email. CLI is *(verify)*: `az rest --method put --url "https://management.azure.com/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.Consumption/budgets/cbc-monthly-150?api-version=2023-05-01"` with a body of `category Cost`, `timeGrain Monthly`, `amount 150`, `timePeriod.startDate` first of the month, and `notifications` for the thresholds above. Create the budget before S2a.

## 1. Remaining genuine blockers

| ID | Blocker | Resolution |
| --- | --- | --- |
| B1 | PostgreSQL Entra authentication is disabled | Stage 3 below (additive; password auth stays enabled) |
| B2 | **RESOLVED in Gate 008F (CI green; final review findings fixed).** Was: worker identity ordering gap. `cbc_worker` must be mapped to the worker identity's object ID before migration 008, but `azure-url-worker-job.bicep` creates that identity only when `deployWorker` **and** `allowPaidProvider` are true, which also creates the scheduled job. Originally the guard required the identity to be a `Create` in the worker what-if (now: it must pre-exist unchanged) | Section 4 |
| B3 | Profile still lacks `publicOrigin`, `oidcIssuer`, `oidcClientId` (known only after the network and Entra stages). The network and identity-only guards now run without them; web and worker need them | Sections 5-7 |
| B4 | Merge of #58 then #59 (a Vercel production deploy unless the Production Branch is isolated first), independent review of the final SHA, Entra tenant and app, Key Vault secrets | Operator checklist sections 2, 3, 5 |

Not blockers: the deployer role gap (apply interactively), backup retention (decide before real customer data), the /24 firewall rule (unchanged), Web Risk key validity (first tested at S7, capped).

## 2. Evidence and profile (read-only)

```powershell
$RG="rg-cbc-prod-canadacentral-001"; $PG="pg-cbc-prod-cc-001"; $KV="kv-cbc-prod-cc-001"; $SUB=(az account show --query id -o tsv); $TENANT=(az account show --query tenantId -o tsv)
# E1-E12 per operator-checklist section 1 (bash script: Git Bash or WSL)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\azure-hosting\inventory-readonly.ps1
# Reuse check: demonstrates whether the EXISTING environment could reach a private endpoint
az containerapp env show -g $RG -n cae-cbc-prod-cc-001 --query "{vnet:properties.vnetConfiguration, zone:properties.zoneRedundant, profiles:properties.workloadProfiles}" -o json
```
**Reuse decision (D1) from that output.** If `vnet` is `null`, the existing environment has no VNet and cannot use the private endpoint. Reusing it would mean opening the server's public firewall to that environment's outbound addresses, which 008E rejected; the new environment is then the one necessary addition. If `vnet` is set, send the output: reuse needs a design change and a gate, not a command. Run N1-N7 from `gate-008e-private-network.md` and send the files.

Then, in the repository, with files kept outside it: set `subscriptionId` and `tenantId` in `infra/azure/cleanstart/cutover-profile.json` locally (identifiers, not secrets; do not commit values without deciding to) and run:
```powershell
node scripts/azure-data/check-deployment-name-collisions.mjs planned.json inventory.json   # inputs per its header
```
`publicOrigin` (after stage 5), `oidcIssuer` and `oidcClientId` (after stage 6) complete the profile. The what-if guard refuses real evidence while any `REQUIRED:` value remains.

## 3. Entra authentication on the existing server (approval: founder, names the server; resolves B1)

Confirm first whether the change restarts the server (portal notice); `cbc_prod` shares it.
```powershell
az postgres flexible-server update -g $RG -n $PG --microsoft-entra-auth Enabled                                   # (verify)
az postgres flexible-server microsoft-entra-admin create -g $RG -s $PG -u "<your UPN>" -i "<your objectId>" -t User  # (verify)
az postgres flexible-server show -g $RG -n $PG --query "{auth:authConfig, state:state}" -o json   # expect activeDirectoryAuth Enabled, passwordAuth Enabled, Ready
```
Do not disable password auth, change firewall rules, or touch `cbc_prod`.

## 4. Worker identity before the schedule (Gate 008F, resolves B2)

**Execution order: sections 5, 6, 7, then 4a, then 8, then 9.** 4a needs the new environment (section 5). Its `existing` references (web identity, Web Risk secret) are used only by the job, so it should not need them; if the what-if reports one as missing, stop and send the output.

Implemented in `azure-url-worker-job.bicep` and the guard; see `docs/gates/gate-008f-worker-identity-separation.md`. Two worker deployments around the database step, each approved on its own:

| Stage | Parameters | Creates | Guard command |
| --- | --- | --- | --- |
| 4a identity only | `provisionWorkerIdentity=true` (job flags false) | `id-cbc-azworker-cc-001` only: no job, schedule, role assignment or provider access | `--component worker-identity --enabled true` (no digest) |
| 8 database | n/a | `cbc_worker` mapped to that identity, migrations 001-011, `verify-schema-011.sql` | n/a |
| 9 job | `deployWorker=true allowPaidProvider=true schemaPrerequisitesVerified=true schemaEvidenceSha256=<hash of the recorded verify-schema-011.sql output> workerImageSha256=<hex>` | role assignments and the scheduled job; the identity must already exist unchanged | `--component worker --enabled true --image-digest <hex> --schema-evidence schema-011-evidence.json --live-target-evidence live-target-evidence.json --principal-id <worker principalId>` (both required) |

Stage 9 commands. Run in the same PowerShell session as stage 4a (it defines `$K`; `$RG`, `$PG`, `$KV` come from section 2). **Re-run the evidence capture of stage 8 within 24 hours before this stage; the guard refuses older evidence.** Every guard call is followed by an exit-code check because a refusal must stop the sequence:
```powershell
$out = node scripts/azure-data/check-schema-evidence.mjs --evidence schema-011-evidence.json; if ($LASTEXITCODE -ne 0) { throw 'schema evidence refused' }
$EV = ($out -replace '.*schemaEvidenceSha256=','').Trim()
$J = $K.Replace(' provisionWorkerIdentity=true'," deployWorker=true allowPaidProvider=true schemaPrerequisitesVerified=true schemaEvidenceSha256=$EV")
az deployment group what-if -g $RG -f infra/azure/hosting/azure-url-worker-job.bicep -p $J.Split(' ') --no-pretty-print -o json > whatif-worker.json
az bicep build --file infra/azure/hosting/azure-url-worker-job.bicep --outfile worker.arm.json
node scripts/azure-data/check-cleanstart-whatif.mjs --profile infra/azure/cleanstart/cutover-profile.json --component worker --enabled true --whatif whatif-worker.json --image-digest <64 hex> --principal-id <worker principalId> --schema-evidence schema-011-evidence.json --live-target-evidence <outside-repo>/live-target-evidence.json --compiled-template worker.arm.json
if ($LASTEXITCODE -ne 0) { throw 'guard refused: do not apply' }
```

```powershell
$K = "environmentName=cae-cbc-azweb-cc-001 registryName=crcbcprodcc001 keyVaultName=$KV webIdentityName=id-cbc-azweb-cc-001 workerIdentityName=id-cbc-azworker-cc-001 workerJobName=caj-cbc-urlworker-cc-001 databaseHost=$PG.postgres.database.azure.com databaseName=cbc_cleanstart webRiskSecretName=cbc-shared-google-web-risk-api-key workerImageSha256=<64 hex> provisionWorkerIdentity=true"
az deployment group what-if -g $RG -f infra/azure/hosting/azure-url-worker-job.bicep -p $K.Split(" ") --no-pretty-print -o json > whatif-worker-identity.json
node scripts/azure-data/check-cleanstart-whatif.mjs --profile infra/azure/cleanstart/cutover-profile.json --component worker-identity --enabled true --whatif whatif-worker-identity.json
az identity show -g $RG -n id-cbc-azworker-cc-001 --query principalId -o tsv      # after the approved apply: input to stage 8
```
**The schema prerequisite is recorded evidence, not an attestation.** Stage 8 produces `schema-011-evidence.json` (the database's own one-line output of `verify-schema-011.sql`). `check-schema-evidence.mjs` accepts it only if it is for `cbc_cleanstart` (never `cbc_prod`), under 24 hours old, carries the exact migration-011 function bodies (md5 against `schema-011-expected.json`, which the disposable harness re-derives on every CI run), shows `cbc_app` and `cbc_worker` unprivileged and unrelated, and the table and RLS counts match. Its SHA-256 becomes `schemaEvidenceSha256`; Bicep refuses the job unless it is 64 characters, the job is tagged with it, and the what-if guard requires the evidence file and a tag equal to its hash. `schemaPrerequisitesVerified=true` is now only the explicit opt-in. Limits: the live-target evidence (R11) now binds the schema evidence to the authenticated server, the worker mapping and database isolation, but a determined operator who fabricates both files is still not stopped by tooling (they are produced by running scripts as you); the worker itself still refuses to claim without 011. Re-running 4a is idempotent (`NoChange`). Provider caps stay 96/day and 2,000/month.

## 5. Network (approval: founder; the founder's own identity applies, the deployer role is not expanded)

```powershell
$P = "postgresServerName=$PG logAnalyticsName=log-cbc-prod-cc-001 vnetName=vnet-cbc-azweb-cc-001 environmentName=cae-cbc-azweb-cc-001 privateEndpointName=pe-cbc-pg-cc-001 deployNetwork=true"
az deployment group what-if -g $RG -f infra/azure/hosting/azure-private-network.bicep -p $P.Split(" ") --no-pretty-print -o json > whatif-network.json
node scripts/azure-data/check-cleanstart-whatif.mjs --profile infra/azure/cleanstart/cutover-profile.json --component network --enabled true --whatif whatif-network.json
```
Expect exactly six `Create`s and no `Modify` or `Delete`. After a human review and approval: `az deployment group create` with the same arguments, then read the new environment's default domain: `az containerapp env show -g $RG -n cae-cbc-azweb-cc-001 --query properties.defaultDomain -o tsv`. `publicOrigin` = `https://ca-cbc-azweb-cc-001.<that domain>`. Check that the server's public endpoint, firewall rule and `cbc_prod` are unchanged.

## 6. Entra External ID and Key Vault secrets (approval: founder)

Portal, in the External ID tenant: confidential app registration; redirect URI exactly `<publicOrigin>/auth/callback`; sign-up/sign-in flow. Record the issuer (`https://<tenant>.ciamlogin.com/<tenant-id>/v2.0`) and client ID.

The founder needs permission to write secrets. **Live evidence E8 (2026-11-30) shows you already hold Key Vault Secrets Officer on the vault, so no role change is needed;** skip the next command unless E8 changes: `az role assignment create --assignee <your objectId> --role "Key Vault Secrets Officer" --scope $(az keyvault show -n $KV --query id -o tsv)`.
```powershell
$S = Join-Path $HOME "cbc-secret-tmp"; New-Item -ItemType Directory -Force $S | Out-Null   # OUTSIDE the repository
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$S\key.pem" -out "$S\cert.pem" -days 365 -subj "/CN=cbc-azweb"   # upload cert.pem to the app registration
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$S\key.pem"))  | Set-Content -NoNewline "$S\key.b64"
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$S\cert.pem")) | Set-Content -NoNewline "$S\cert.b64"
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)   # works on Windows PowerShell 5.1 and 7
"k1:" + [Convert]::ToBase64String($b).TrimEnd('=').Replace('+','-').Replace('/','_') | Set-Content -NoNewline "$S\state.txt"
az keyvault secret set --vault-name $KV --name cbc-azweb-oidc-client-key  --file "$S\key.b64"   --query id -o tsv
az keyvault secret set --vault-name $KV --name cbc-azweb-oidc-client-cert --file "$S\cert.b64"  --query id -o tsv
az keyvault secret set --vault-name $KV --name cbc-azweb-oidc-state-keys  --file "$S\state.txt" --query id -o tsv
Remove-Item -Recurse -Force $S
```
The web Bicep reads these three secrets as existing resources, so they must exist before stage 7. Never paste values into chat. Do not remove your existing Secrets Officer assignment.

## 7. Image and web (approval names environment and digest)

Build by digest with `azure-deploy.yml` (`environment=staging`, `image_flavor=azure-native`, merged SHA). Then:
```powershell
$W = "environmentName=cae-cbc-azweb-cc-001 registryName=crcbcprodcc001 keyVaultName=$KV webIdentityName=id-cbc-azweb-cc-001 webAppName=ca-cbc-azweb-cc-001 databaseHost=$PG.postgres.database.azure.com databaseName=cbc_cleanstart publicOrigin=<origin> oidcIssuer=<issuer> oidcClientId=<client id> oidcStateActiveKid=k1 oidcStateSecretName=cbc-azweb-oidc-state-keys oidcClientKeySecretName=cbc-azweb-oidc-client-key oidcClientCertSecretName=cbc-azweb-oidc-client-cert webImageSha256=<64 hex> deployWeb=true minReplicas=0"
az deployment group what-if -g $RG -f infra/azure/hosting/azure-only-web.bicep -p $W.Split(" ") --no-pretty-print -o json > whatif-web.json
az bicep build --file infra/azure/hosting/azure-only-web.bicep --outfile web.arm.json
node scripts/azure-data/check-cleanstart-whatif.mjs --profile infra/azure/cleanstart/cutover-profile.json --component web --enabled true --whatif whatif-web.json --image-digest <64 hex> --compiled-template web.arm.json
```
Real what-if output leaves the registry and Key Vault addresses as `reference()` expressions, masks secret names as `*******` and omits `principalType`. The guard accepts only the exact expressions for the profile's own registry and vault, and proves the masked and missing fields from `web.arm.json`, which must be built from the same commit (`az bicep build` compiles locally and does not sign in to Azure).
After guard and human review, `az deployment group create` with the same arguments. Check `https://<origin>/api/healthz` returns 200. The web identity now exists; read its principal ID: `az identity show -g $RG -n id-cbc-azweb-cc-001 --query principalId -o tsv`.

## 8. Clean-start database (approval: founder, `cbc_cleanstart` only; needs stage 4a done)

Connect with an Entra token and verified TLS (AGENTS.md section 14). Your workstation must be inside the existing /24 rule.
```powershell
$env:PGPASSWORD = (az account get-access-token --resource-type oss-rdbms --query accessToken -o tsv)
$C = "host=$PG.postgres.database.azure.com port=5432 user=<your UPN> sslmode=verify-full sslrootcert=system"
psql "$C dbname=postgres" -v ON_ERROR_STOP=1 -c "CREATE ROLE cbc_owner NOLOGIN" -c "GRANT cbc_owner TO CURRENT_USER" -c "CREATE DATABASE cbc_cleanstart OWNER cbc_owner"
psql "$C dbname=postgres" -v ON_ERROR_STOP=1 -c "SELECT * FROM pgaadauth_create_principal_with_oid('cbc_app','<web principalId>','service',false,false)" -c "SELECT * FROM pgaadauth_create_principal_with_oid('cbc_worker','<worker principalId>','service',false,false)" -c "ALTER ROLE cbc_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS" -c "ALTER ROLE cbc_worker NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT"
$env:PGOPTIONS = "-c role=cbc_owner"
Get-ChildItem infra/db/migrations/0*.sql | Sort-Object Name | ForEach-Object { psql "$C dbname=cbc_cleanstart" -v ON_ERROR_STOP=1 --single-transaction -f $_.FullName; if ($LASTEXITCODE) { throw "stop at $($_.Name)" } }
psql "$C dbname=cbc_cleanstart" -v ON_ERROR_STOP=1 -c "INSERT INTO public.trusted_identity_issuers(issuer, description) VALUES ('<issuer>','CBC Entra External ID')"
psql "$C dbname=cbc_cleanstart" -X -q -v ON_ERROR_STOP=1 -At -o schema-011-evidence.json -f scripts/azure-data/verify-schema-011.sql   # aborts on any missing prerequisite; writes the evidence
node scripts/azure-data/check-schema-evidence.mjs --evidence schema-011-evidence.json   # must print: schema evidence accepted. schemaEvidenceSha256=<hash>
Remove-Item Env:PGPASSWORD, Env:PGOPTIONS
# Live-target verification (same stage, no new gate): server identity, worker/web principal mapping, isolation, bound to the schema evidence hash.
pwsh -File scripts/azure-data/verify-live-target.ps1 -ProfilePath infra/azure/cleanstart/cutover-profile.json -SchemaEvidence schema-011-evidence.json -OutFile <outside-repo>/live-target-evidence.json
node scripts/azure-data/check-live-target-evidence.mjs --profile infra/azure/cleanstart/cutover-profile.json --evidence <outside-repo>/live-target-evidence.json --schema-evidence schema-011-evidence.json   # must print: live-target evidence accepted
```
The live-target record is read-only (read-only session, catalog queries, `az` show/list). It records the authenticated server resource ID and FQDN, `verify-full` TLS, Entra enabled, the unchanged firewall (only `admin-current-ip`, at most a /24), that `cbc_worker` and `cbc_app` each map to exactly the worker and web identity principal IDs, that neither can create in `cbc_prod` or `public` or owns objects, and the SHA-256 of the schema evidence it is bound to. `pgaadauth_list_principals` has not been exercised against a real server; if it is unavailable or its columns differ, the script writes nothing and R13 stays blocked (fail closed): report the error, do not hand-edit evidence.
Every command names `postgres` or `cbc_cleanstart`; none names `cbc_prod`. Roles are server-wide: see the residual in `inventory-reconciliation-20261129.md` section 4a. Rollback before users exist: `DROP DATABASE cbc_cleanstart`, then drop the three roles.

## 9. Acceptance, worker and cost (approvals per stage)

S5 and S6 (sign-in with new accounts A and B, scan, isolation) use `operator-checklist.md` sections 6-7. S7 (stage 9 above): the worker what-if as in stage 9 above (`schemaEvidenceSha256` and `--schema-evidence` included; schedule `*/5 * * * *`, caps 96/2000 by default); the Web Risk key's validity is first exercised here, at most one paid call in the first run. S7 minimum permissions are already in the IaC: AcrPull on the registry and Key Vault Secrets User on the single Web Risk secret, plus database role `cbc_worker` with only the 008/009/011 function grants. S8: compare Cost Management after 7 days with section 0.
