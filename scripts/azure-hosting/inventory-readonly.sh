#!/usr/bin/env bash
# READ-ONLY Azure inventory (E1-E10 of docs/azure/gate-008d-cutover-readiness.md). For a founder/operator who is signed in
# with `az login`; no agent has Azure access. Every command is a show/list. Outputs go to a LOCAL directory (default
# ./cbc-inventory-<UTC time>) which must stay out of the repository. Secret VALUES are never requested.
set -u
RG="${CBC_RG:-rg-cbc-prod-canadacentral-001}"
ENV_NAME="${CBC_ENV:-cae-cbc-prod-cc-001}"
KV="${CBC_KV:-kv-cbc-prod-cc-001}"
PG="${CBC_PG:-pg-cbc-prod-cc-001}"
OUT="${1:-./cbc-inventory-$(date -u +%Y%m%dT%H%M%SZ)}"
mkdir -p "$OUT"
run() { local name="$1"; shift; if "$@" -o json >"$OUT/$name.json" 2>"$OUT/$name.err"; then echo "ok   $name"; else echo "FAIL $name (see $OUT/$name.err)"; fi; }
run E1-account            az account show
run E2-resources          az resource list -g "$RG"
run E3-environment        az containerapp env show -g "$RG" -n "$ENV_NAME" --query "{domain:properties.defaultDomain,state:properties.provisioningState}"
run E4-kv-rbac            az keyvault show -n "$KV" --query "properties.enableRbacAuthorization"
run E5-kv-secret-names    az keyvault secret list --vault-name "$KV" --query "[].name"
run E6-postgres           az postgres flexible-server show -g "$RG" -n "$PG" --query "{v:version,auth:authConfig,state:state,sku:sku.name}"
run E7-databases          az postgres flexible-server db list -g "$RG" -s "$PG" --query "[].name"
KV_ID="$(az keyvault show -n "$KV" --query id -o tsv 2>/dev/null)"
if [ -n "$KV_ID" ]; then run E8-kv-roles az role assignment list --scope "$KV_ID" --include-inherited; else echo "FAIL E8-kv-roles (Key Vault id not found; skipped)"; fi
run E10-deployments       az deployment group list -g "$RG" --query "[].{n:name,t:properties.timestamp,s:properties.provisioningState}"
run E11-containerapps     az containerapp list -g "$RG" --query "[].{n:name,rev:properties.latestRevisionName,min:properties.template.scale.minReplicas,max:properties.template.scale.maxReplicas}"
run E12-jobs              az containerapp job list -g "$RG" --query "[].{n:name,cron:properties.configuration.scheduleTriggerConfig.cronExpression,state:properties.provisioningState}"
echo "E9 (cost): capture in Cost Management for the month to date; it is not scripted to avoid a billing-scope call."
echo "Review the files locally. Do not commit or paste them with tenant/subscription IDs you consider sensitive."
