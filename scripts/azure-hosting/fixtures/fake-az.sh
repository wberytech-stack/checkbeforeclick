#!/usr/bin/env bash
# Offline stand-in for `az` used only by CI to exercise inventory-readonly.ps1. Prints canned JSON; never contacts Azure.
a="$*"
case "$a" in
  "account show"*) echo '{"id":"00000000-0000-0000-0000-000000000001","tenantId":"00000000-0000-0000-0000-000000000002","state":"Enabled","user":{"name":"founder@example.test"}}';;
  "resource list --resource-type Microsoft.Network/virtualNetworks"*) echo '[{"type":"Microsoft.Network/virtualNetworks","name":"vnet-elsewhere"}]';;
  "resource list"*) echo '[{"type":"Microsoft.App/containerApps","name":"ca-cbc-web-stg-cc-001"},{"type":"Microsoft.App/managedEnvironments","name":"cae-cbc-prod-cc-001"},{"type":"Microsoft.ContainerRegistry/registries","name":"crcbcprodcc001"},{"type":"Microsoft.KeyVault/vaults","name":"kv-cbc-prod-cc-001"},{"type":"Microsoft.DBforPostgreSQL/flexibleServers","name":"pg-cbc-prod-cc-001"},{"type":"Microsoft.ManagedIdentity/userAssignedIdentities","name":"id-cbc-web-cc-001"},{"type":"Microsoft.ManagedIdentity/userAssignedIdentities","name":"id-cbc-deploy-cc-001"},{"type":"Microsoft.OperationalInsights/workspaces","name":"log-cbc-prod-cc-001"},{"type":"Microsoft.Insights/components","name":"unsupported-type-is-filtered"},{"type":"Microsoft.KeyVault/vaults/secrets","name":"kv/with-slash"}]';;
  "containerapp env show"*) echo '{"properties":{"defaultDomain":"example.canadacentral.azurecontainerapps.io","provisioningState":"Succeeded","vnetConfiguration":null}}';;
  "keyvault show"*) echo '{"id":"/subscriptions/s/resourceGroups/rg/providers/Microsoft.KeyVault/vaults/kv-cbc-prod-cc-001","properties":{"enableRbacAuthorization":true,"enableSoftDelete":true,"enablePurgeProtection":true}}';;
  "keyvault secret list"*) echo '[{"name":"cbc-shared-google-web-risk-api-key"}]';;
  "postgres flexible-server show"*) echo '{"id":"/subscriptions/s/resourceGroups/rg/providers/Microsoft.DBforPostgreSQL/flexibleServers/pg-cbc-prod-cc-001","version":"16","state":"Ready","sku":{"name":"Standard_B2s"},"authConfig":{"activeDirectoryAuth":"Disabled","passwordAuth":"Enabled"},"network":{"publicNetworkAccess":"Enabled","delegatedSubnetResourceId":null,"privateDnsZoneArmResourceId":null},"backup":{"backupRetentionDays":7,"geoRedundantBackup":"Disabled"}}';;
  "postgres flexible-server db list"*) echo '[{"name":"postgres"},{"name":"cbc_prod"}]';;
  "role assignment list"*) echo '[]';;
  "deployment group list"*) echo '[{"name":"d1","properties":{"timestamp":"2026-01-01T00:00:00Z","provisioningState":"Succeeded"}}]';;
  "containerapp list"*) echo '[{"name":"ca-cbc-web-stg-cc-001","properties":{"latestRevisionName":"r1","template":{"scale":{"minReplicas":0,"maxReplicas":1}}}}]';;
  "containerapp job list"*) echo '[]';;
  "network private-link-resource list"*) echo '[{"properties":{"groupId":"postgresqlServer"}}]';;
  "network private-endpoint-connection list"*) echo '[]';;
  "network vnet list"*)
    # mirrors the installed CLI: -g/--resource-group is required
    case "$a" in *" -g "*|*"--resource-group"*) ;; *) echo "ERROR: the following arguments are required: --resource-group/-g" >&2; exit 2;; esac
    echo '[{"type":"Microsoft.Network/virtualNetworks","name":"vnet-other","addressSpace":{"addressPrefixes":["10.1.0.0/16"]}}]';;
  "network private-dns zone list"*) echo '[]';;
  "network private-endpoint list"*) echo '[]';;
  "provider show"*) echo '{"namespace":"Microsoft.X","registrationState":"Registered","resourceTypes":[{"resourceType":"huge"}]}';;
  *) echo "fake-az: unexpected command: $a" >&2; exit 2;;
esac
