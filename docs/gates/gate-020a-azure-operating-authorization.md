# Gate 020A: adopt section 20A and the first Azure operating authorization (docs only)

**Goal.** Adopt the amendment drafted on PR #59 (`docs/governance/proposed-amendment-agents-md.patch`, applied here unchanged) and the first authorization record, `docs/authorizations/2026-12-16-azure-staging.md`, so an agent session on the founder's PC may run the enumerated staging steps.

**Requested by.** The founder, 2026-12-16 ("Set up my PC anyway"), after choosing to let Claude run steps on the founder's PC.

**Changed files.** `AGENTS.md` (sections 6.3, 8, 20 and new 20A), `docs/authorizations/2026-12-16-azure-staging.md`, this document. No code, workflow, dependency or infrastructure change.

**Effect of merging.** Docs only. If Vercel still publishes `master`, it would republish the same application code with these three files added; no behaviour changes.

**Action log.** (filled per section 20A item 5; empty at adoption)

| Date | Action (record item) | Command and target | Result |
| --- | --- | --- | --- |
| 2026-12-16 | Image build (item 2) | `az acr build -r crcbcprodcc001 -f Dockerfile.azure-web -t cbc-azure-web:d43dc43ade3059ebdbe27cb9b3d0de6ac450c6b8 .`, from `gate-008b-azure-oidc-foundation` at `d43dc43` | ACR run `cx1` succeeded; digest `sha256:2e3abf4f…d486` (abbreviated as reported by the founder's PC session) |
| 2026-12-16 | Image build (item 2) | `az acr build -r crcbcprodcc001 -f Dockerfile.azure-worker -t cbc-azure-worker:d43dc43ade3059ebdbe27cb9b3d0de6ac450c6b8 .`, same commit | ACR run `cx2` succeeded; digest `sha256:95fa7fa6…5427` (abbreviated as reported) |
| 2026-12-16 | Post-check (item 4) | `az acr repository show` for both tags | Digests matched the build runs; the founder then ran `az logout` |

Production approval (section 20A item 7): the founder's comment on PR #67 (issue comment `7775099650`, 2026-12-16T14:59:49Z) states that this record includes the production resource group `rg-cbc-prod-canadacentral-001`. The comment was posted after the merge (2026-12-16T09:53:33Z) and says it also covers the image builds above. The step 5 session below ran after that comment.

Step 5 web what-if session, 2026-12-16. Repository at `62165520e6d7a82a012cfa941e88b98b4662a4f5` (`gate-008b-azure-oidc-foundation`), after `npm ci --ignore-scripts`. Credential: the founder's `az login --tenant c1ee93a7-7bcb-4268-a528-cec5cf08b46d`, completed by the founder in the browser and ended with `az logout`. Read-only throughout; `az deployment group create` was not run.

| Date | Action (record item) | Command and target | Result |
| --- | --- | --- | --- |
| 2026-12-16 | Target check (item 1) | `az account show`; `az group show -n rg-cbc-prod-canadacentral-001` | Subscription `62396a6e-7161-417b-b731-c2a51fed34d4`, tenant `c1ee93a7-7bcb-4268-a528-cec5cf08b46d`, resource group in `canadacentral`; all match the record |
| 2026-12-16 | Digest lookup (item 1) | `az acr repository show -n crcbcprodcc001 --image cbc-azure-web:d43dc43ade3059ebdbe27cb9b3d0de6ac450c6b8 --query digest` | `sha256:2e3abf4fa1ae3c54e84040dde0acab0d8bdc8a4c5d81081c81d50b78f8bbd486`; matches the image build row above |
| 2026-12-16 | What-if (item 1) | `az deployment group what-if -g rg-cbc-prod-canadacentral-001 -f infra/azure/hosting/azure-only-web.bicep` with the web parameters (`deployWeb=true`, `minReplicas=0`, `webImageSha256` as above, OIDC issuer and client ID from Gate 020B, Key Vault secret names only) | Succeeded. 6 Create: Container App `ca-cbc-azweb-cc-001`, managed identity `id-cbc-azweb-cc-001`, AcrPull role assignment on `crcbcprodcc001`, and Key Vault Secrets User role assignments on the three `cbc-azweb-oidc-*` secrets. 15 Ignore (existing resources). No Modify or Delete |
| 2026-12-16 | Guard (item 1) | `node scripts/azure-data/check-cleanstart-whatif.mjs --profile infra/azure/cleanstart/cutover-profile.json --component web --enabled true --whatif <what-if output> --image-digest <digest>` | **Refused** (exit 1, 16 REFUSE lines): registry pull identity, the three secrets and their references, image digest, the three OIDC secret env references, and `principalType` on the four role assignments. The what-if output shows unresolved `reference()` expressions for the image, registry server, Key Vault URLs and `principalId`, masked secret names, and no `principalType` field at all on the role assignments (the field is omitted, not null), although the template sets `'ServicePrincipal'`. This was a mismatch between the guard and the real what-if format; see the reruns below |
| 2026-12-16 | End of session | `az logout` | Exit 0 |
| 2026-12-16 | Offline guard rerun (item 1) | Same guard command at `62165520e6d7a82a012cfa941e88b98b4662a4f5` against the saved what-if output; no Azure sign-in | **Refused** again (exit 1), the same 16 REFUSE lines |
| 2026-12-16 | Offline guard rerun (item 1) | At `33f29887323c80ee75d0a980d3c154ac614447c2` (`gate-008b-azure-oidc-foundation`, "Accept the real Azure what-if format in the web guard"): `az bicep build --file infra/azure/hosting/azure-only-web.bicep --outfile <scratch>/web.arm.json`, then the guard with `--image-digest 2e3abf4fa1ae3c54e84040dde0acab0d8bdc8a4c5d81081c81d50b78f8bbd486 --compiled-template <scratch>/web.arm.json` against the same saved what-if output; no Azure sign-in | **Accepted** (exit 0): "clean-start what-if accepted for web (enabled=true). A human review is still required before any approved apply." Same 6 Create and 15 Ignore. The masked secret names and the omitted `principalType` are proven from the compiled template. No deployment was run |
| 2026-12-16 | Target check (item 1) | New session: the founder's `az login --tenant c1ee93a7-7bcb-4268-a528-cec5cf08b46d`, completed by the founder in the browser; `az account show`; `az keyvault show -n kv-cbc-prod-cc-001` | Subscription `62396a6e-7161-417b-b731-c2a51fed34d4`, tenant `c1ee93a7-7bcb-4268-a528-cec5cf08b46d`; the vault is in `rg-cbc-prod-canadacentral-001` and uses RBAC authorization |
| 2026-12-16 | Key Vault secret metadata (item 1) | `az keyvault secret list --vault-name kv-cbc-prod-cc-001 --query "[?starts_with(name, 'cbc-azweb-oidc-')].{name:name, enabled:attributes.enabled}"`, metadata only; `az keyvault secret show` was declined because it returns the value | `cbc-azweb-oidc-client-cert`, `cbc-azweb-oidc-client-key` and `cbc-azweb-oidc-state-keys` exist and are enabled. No secret value was read |
| 2026-12-16 | End of session | `az logout` | Exit 0 |

Web app deployment, 2026-12-16. **Founder action, not an agent action under this record.** The record does not permit deployments (section 20). The founder signed in with `az login --tenant c1ee93a7-7bcb-4268-a528-cec5cf08b46d` and ran the deployment as human operator, from this repository at `33f29887323c80ee75d0a980d3c154ac614447c2`, after the guard accepted the what-if at that commit. The agent declined to run the deployment and ran only the read-only post-checks.

| Date | Action (record item) | Command and target | Result |
| --- | --- | --- | --- |
| 2026-12-16 | Deployment (**founder**, section 20) | `az deployment group create -g rg-cbc-prod-canadacentral-001 -n cbc-azweb-stg-33f2988 -f infra/azure/hosting/azure-only-web.bicep` with the same web parameters as the what-if (`webImageSha256=2e3abf4fa1ae3c54e84040dde0acab0d8bdc8a4c5d81081c81d50b78f8bbd486`, `deployWeb=true`, `minReplicas=0`) | Succeeded at 2026-12-16T18:50:30Z in 29 s, mode Incremental. Six output resources: Container App `ca-cbc-azweb-cc-001`, identity `id-cbc-azweb-cc-001`, and the four role assignments from the what-if. Output `webFqdn` `ca-cbc-azweb-cc-001.jollyforest-b640f652.canadacentral.azurecontainerapps.io` |
| 2026-12-16 | Post-check (item 4) | `az identity show -g rg-cbc-prod-canadacentral-001 -n id-cbc-azweb-cc-001` | principalId `bc547798-548a-4d83-9987-894966dedc16`, clientId `449f98e5-513d-43b2-a4d4-767f540b898c` |
| 2026-12-16 | Post-check (item 4) | `az role assignment list --assignee-object-id bc547798-… --all` | Exactly four, all `principalType` ServicePrincipal: AcrPull on `crcbcprodcc001`, and Key Vault Secrets User on each of the three `cbc-azweb-oidc-*` secrets. Nothing else |
| 2026-12-16 | Post-check (item 4) | `az containerapp show` and `az containerapp revision list` for `ca-cbc-azweb-cc-001` | Provisioning Succeeded, Running; environment `cae-cbc-azweb-cc-001`; ingress external, HTTPS only; image `crcbcprodcc001.azurecr.io/cbc-azure-web@sha256:2e3abf4f…d486` (the approved digest); scale min 0 / max 1; one revision `ca-cbc-azweb-cc-001--ssrnyp8`, active, Healthy, 1 replica |
| 2026-12-16 | Post-check (item 4) | HTTPS GET `https://ca-cbc-azweb-cc-001.jollyforest-b640f652.canadacentral.azurecontainerapps.io/api/healthz` | 200, body `{"status":"ok"}` |
| 2026-12-16 | End of session | `az logout` | Exit 0 |

Not exercised: sign-in through the External ID user flow, and any database connection from the app.

Step 6, worker identity only (record item 3), 2026-12-16. Repository at `33f29887323c80ee75d0a980d3c154ac614447c2` (`gate-008b-azure-oidc-foundation`). Credential: the founder's `az login --tenant c1ee93a7-7bcb-4268-a528-cec5cf08b46d`, completed by the founder in the browser and ended with `az logout`. The founder reviewed the what-if and guard result and confirmed the apply before it ran (section 20A item 3).

| Date | Action (record item) | Command and target | Result |
| --- | --- | --- | --- |
| 2026-12-16 | Target check (item 1) | `az account show` | Subscription `62396a6e-7161-417b-b731-c2a51fed34d4`, tenant `c1ee93a7-7bcb-4268-a528-cec5cf08b46d`; match the record |
| 2026-12-16 | Digest lookup (item 1) | `az acr repository show -n crcbcprodcc001 --image cbc-azure-worker:d43dc43ade3059ebdbe27cb9b3d0de6ac450c6b8 --query digest` | `sha256:95fa7fa65baa584a4aa35139616c662960686d671e2fc1db7476d78a7c3b5427`; matches the worker image build row above |
| 2026-12-16 | What-if (item 3) | `az deployment group what-if -g rg-cbc-prod-canadacentral-001 -f infra/azure/hosting/azure-url-worker-job.bicep` with `provisionWorkerIdentity=true`, `deployWorker` left at its default of false, `workerIdentityName=id-cbc-azworker-cc-001`, `workerJobName=caj-cbc-urlworker-cc-001`, `workerImageSha256` as above, and Key Vault secret names only | Succeeded. Exactly 1 Create: `Microsoft.ManagedIdentity/userAssignedIdentities` `id-cbc-azworker-cc-001` (canadacentral, tags `component=url-worker`, `project=checkbeforeclick`). 17 Ignore. No Modify or Delete; no job and no role assignment |
| 2026-12-16 | Guard (item 3) | `node scripts/azure-data/check-cleanstart-whatif.mjs --profile infra/azure/cleanstart/cutover-profile.json --component worker-identity --enabled true --whatif <what-if output>` | **Accepted** (exit 0): "clean-start what-if accepted for worker-identity (enabled=true). A human review is still required before any approved apply." |
| 2026-12-16 | Apply (item 3) | `az deployment group create -g rg-cbc-prod-canadacentral-001 -n cbc-azworker-identity-33f2988 -f infra/azure/hosting/azure-url-worker-job.bicep` with the same parameters, after the founder's confirmation | Succeeded at 2026-12-16T19:46:50Z in 3 s. One output resource: `id-cbc-azworker-cc-001`. Outputs `workerJobEnabled` false, `workerJobName` empty |
| 2026-12-16 | Post-check (item 4) | `az identity show -g rg-cbc-prod-canadacentral-001 -n id-cbc-azworker-cc-001` | principalId `5f36f71c-46de-4ed7-b512-3f745731da2c`, clientId `415e5a9c-a064-4f63-bff7-f7ff0f3324e1` |
| 2026-12-16 | Post-check (item 4) | `az role assignment list --assignee-object-id 5f36f71c-… --all` | `[]` (none, as expected) |
| 2026-12-16 | Post-check (item 4) | `az containerapp job list -g rg-cbc-prod-canadacentral-001` | `[]`: no `caj-cbc-urlworker-cc-001` and no other job |
| 2026-12-16 | End of session | `az logout` | Exit 0 |

