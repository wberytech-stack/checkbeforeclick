#Requires -Version 5.1
<#
READ-ONLY Azure inventory collector for Windows PowerShell 5.1 or PowerShell 7, using the existing `az login` session.
Produces the evidence files named in docs/azure/operator-checklist.md section 1 and docs/azure/gate-008e-private-network.md
section 5 (E1-E8, E10-E12, N1-N6), plus planned.json / inventory.json for check-deployment-name-collisions.mjs and
profile-values.json for cutover-profile.json. Every `az` call is a show/list; secret VALUES, tokens and keys are never requested.
No agent has Azure access: the founder or an approved operator runs this. Output stays OUTSIDE the repository.

  pwsh -NoProfile -File scripts\azure-hosting\inventory-readonly.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\azure-hosting\inventory-readonly.ps1
#>
[CmdletBinding()]
param(
  [string]$OutDir = (Join-Path $HOME ('cbc-inventory-' + (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ'))),
  [string]$ResourceGroup = 'rg-cbc-prod-canadacentral-001',
  [string]$Environment = 'cae-cbc-prod-cc-001',
  [string]$KeyVault = 'kv-cbc-prod-cc-001',
  [string]$Postgres = 'pg-cbc-prod-cc-001',
  [string]$ProfilePath = '',
  [string]$AzCommand = 'az'
)
$ErrorActionPreference = 'Continue'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
if ($ProfilePath -eq '') { $ProfilePath = Join-Path $repoRoot 'infra/azure/cleanstart/cutover-profile.json' }
if (-not [IO.Path]::IsPathRooted($OutDir)) { $OutDir = Join-Path (Get-Location).Path $OutDir }   # relative to the PowerShell location, not the process directory
$outFull = [IO.Path]::GetFullPath($OutDir)
$sep = [IO.Path]::DirectorySeparatorChar
$repoPrefix = $repoRoot.TrimEnd('\','/') + $sep
if (($outFull.TrimEnd('\','/') + $sep).StartsWith($repoPrefix, [StringComparison]::OrdinalIgnoreCase)) {
  throw "Refusing to write evidence inside the repository ($repoRoot). Choose -OutDir outside it."
}
New-Item -ItemType Directory -Force -Path $outFull | Out-Null

$utf8 = New-Object System.Text.UTF8Encoding($false)
$script:Results = @()
$script:Json = @{}

function Assert-ReadOnly([string[]]$AzArgs) {
  $words = @(); foreach ($a in $AzArgs) { if ($a.StartsWith('-')) { break }; $words += $a }
  $last = $words[$words.Count - 1]
  if ($last -ne 'show' -and $last -ne 'list') { throw "Not a show/list command: az $($AzArgs -join ' ')" }
  foreach ($bad in @('login','logout','get-access-token','keys','credential','create','update','delete','set','add','assign','deploy','restart','start','stop','purge','recover','restore','apply','import','upload','download','remove','revoke','rotate','backup','swap','cancel')) {
    if ($words -contains $bad) { throw "Forbidden verb '$bad' in: az $($AzArgs -join ' ')" }
  }
  if (($words -contains 'secret') -and $last -ne 'list') { throw "Only 'secret list' (names) is allowed: az $($AzArgs -join ' ')" }
}

# Runs one read-only az call, saves the raw or projected JSON, and records ok/FAIL. Returns the parsed object or $null.
function Invoke-Evidence([string]$Name, [string[]]$AzArgs, [scriptblock]$Project = $null) {
  Assert-ReadOnly $AzArgs
  $errPath = Join-Path $outFull "$Name.err"
  $argList = $AzArgs + @('--output', 'json')
  $raw = & $AzCommand @argList 2> $errPath
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    $script:Results += [pscustomobject]@{ Name = $Name; Status = 'FAIL'; Detail = "exit $code, see $Name.err" }
    Write-Host "FAIL $Name (see $Name.err)"
    return $null
  }
  if ((Test-Path $errPath) -and ((Get-Item $errPath).Length -eq 0)) { Remove-Item $errPath -Force }
  $text = ($raw | Out-String).Trim()
  # Empty or unparsable output is a failure, never a silent null (E3's vnetConfiguration null must be a real answer).
  $obj = $null
  $parseOk = $text -ne ''
  if ($parseOk) { try { $obj = $text | ConvertFrom-Json } catch { $parseOk = $false } }
  if (-not $parseOk) {
    $script:Results += [pscustomobject]@{ Name = $Name; Status = 'FAIL'; Detail = 'empty or unparsable az output' }
    Write-Host "FAIL $Name (empty or unparsable az output)"
    return $null
  }
  $out = $obj
  if ($Project -ne $null) { $out = & $Project $obj }
  $body = ConvertTo-Json -InputObject $out -Depth 20
  [IO.File]::WriteAllText((Join-Path $outFull "$Name.json"), $body, $utf8)
  $script:Results += [pscustomobject]@{ Name = $Name; Status = 'ok'; Detail = '' }
  $script:Json[$Name] = $out
  Write-Host "ok   $Name"
  return $out
}

# ConvertFrom-Json turns an empty array into $null; never emit a phantom null item.
function Items($o) { @($o | Where-Object { $_ -ne $null }) }
function Names($items) { @(Items $items | ForEach-Object { $_.name }) }

$acct = Invoke-Evidence 'E1-account' @('account', 'show')
$res  = Invoke-Evidence 'E2-resources' @('resource', 'list', '-g', $ResourceGroup)
$null = Invoke-Evidence 'E3-environment' @('containerapp', 'env', 'show', '-g', $ResourceGroup, '-n', $Environment) {
  param($o) [pscustomobject]@{ domain = $o.properties.defaultDomain; state = $o.properties.provisioningState; vnetConfiguration = $o.properties.vnetConfiguration }
}
$kv = Invoke-Evidence 'E4-kv-rbac' @('keyvault', 'show', '-n', $KeyVault) {
  param($o) [pscustomobject]@{ enableRbacAuthorization = $o.properties.enableRbacAuthorization; enableSoftDelete = $o.properties.enableSoftDelete; enablePurgeProtection = $o.properties.enablePurgeProtection; id = $o.id }
}
$null = Invoke-Evidence 'E5-kv-secret-names' @('keyvault', 'secret', 'list', '--vault-name', $KeyVault) { param($o) , @(Names $o) }
$pg = Invoke-Evidence 'E6-postgres' @('postgres', 'flexible-server', 'show', '-g', $ResourceGroup, '-n', $Postgres) {
  param($o) [pscustomobject]@{
    v = $o.version; auth = $o.authConfig; state = $o.state; sku = $o.sku.name; id = $o.id
    network = [pscustomobject]@{ publicNetworkAccess = $o.network.publicNetworkAccess; delegatedSubnetResourceId = $o.network.delegatedSubnetResourceId; privateDnsZoneArmResourceId = $o.network.privateDnsZoneArmResourceId }
    backup = [pscustomobject]@{ backupRetentionDays = $o.backup.backupRetentionDays; geoRedundantBackup = $o.backup.geoRedundantBackup }
  }
}
$null = Invoke-Evidence 'E7-databases' @('postgres', 'flexible-server', 'db', 'list', '-g', $ResourceGroup, '-s', $Postgres) { param($o) , @(Names $o) }
if ($kv -ne $null -and $kv.id) {
  $null = Invoke-Evidence 'E8-kv-roles' @('role', 'assignment', 'list', '--scope', [string]$kv.id, '--include-inherited')
} else {
  $script:Results += [pscustomobject]@{ Name = 'E8-kv-roles'; Status = 'FAIL'; Detail = 'Key Vault id not available; skipped' }
  Write-Host 'FAIL E8-kv-roles (Key Vault id not available; skipped)'
}
$null = Invoke-Evidence 'E10-deployments' @('deployment', 'group', 'list', '-g', $ResourceGroup) {
  param($o) , @(Items $o | ForEach-Object { [pscustomobject]@{ n = $_.name; t = $_.properties.timestamp; s = $_.properties.provisioningState } })
}
$null = Invoke-Evidence 'E11-containerapps' @('containerapp', 'list', '-g', $ResourceGroup) {
  param($o) , @(Items $o | ForEach-Object { [pscustomobject]@{ n = $_.name; rev = $_.properties.latestRevisionName; min = $_.properties.template.scale.minReplicas; max = $_.properties.template.scale.maxReplicas } })
}
$null = Invoke-Evidence 'E12-jobs' @('containerapp', 'job', 'list', '-g', $ResourceGroup) {
  param($o) , @(Items $o | ForEach-Object { [pscustomobject]@{ n = $_.name; cron = $_.properties.configuration.scheduleTriggerConfig.cronExpression; state = $_.properties.provisioningState } })
}

# Private-network prerequisites N1-N6 (N7 is the Pricing Calculator; not scripted).
if ($pg -ne $null -and $pg.id) {
  $null = Invoke-Evidence 'N1-private-link-resources' @('network', 'private-link-resource', 'list', '--id', [string]$pg.id) {
    param($o) , @(Items $o | ForEach-Object { if ($_.groupId) { $_.groupId } else { $_.properties.groupId } })
  }
  $null = Invoke-Evidence 'N5-private-endpoint-connections' @('network', 'private-endpoint-connection', 'list', '--id', [string]$pg.id)
  $null = Invoke-Evidence 'N2-postgres-network' @('postgres', 'flexible-server', 'show', '-g', $ResourceGroup, '-n', $Postgres) {
    param($o) [pscustomobject]@{ subnet = $o.network.delegatedSubnetResourceId; dnsZone = $o.network.privateDnsZoneArmResourceId; public = $o.network.publicNetworkAccess }
  }
} else {
  foreach ($n in @('N1-private-link-resources', 'N2-postgres-network', 'N5-private-endpoint-connections')) {
    $script:Results += [pscustomobject]@{ Name = $n; Status = 'FAIL'; Detail = 'PostgreSQL server id not available; skipped' }
    Write-Host "FAIL $n (PostgreSQL server id not available; skipped)"
  }
}
# The installed CLI requires -g for `network vnet list`. N3-vnets lists the target resource group (with address prefixes);
# N3-vnets-all lists virtual networks in the whole subscription by name (resource list has no group requirement).
$vnets = Invoke-Evidence 'N3-vnets' @('network', 'vnet', 'list', '-g', $ResourceGroup)
$vnetsAll = Invoke-Evidence 'N3-vnets-all' @('resource', 'list', '--resource-type', 'Microsoft.Network/virtualNetworks')
$zones = Invoke-Evidence 'N4-private-dns-zones' @('network', 'private-dns', 'zone', 'list')
$pes   = Invoke-Evidence 'N5b-private-endpoints' @('network', 'private-endpoint', 'list')
$pNet  = Invoke-Evidence 'N6-provider-network' @('provider', 'show', '--namespace', 'Microsoft.Network') { param($o) [pscustomobject]@{ namespace = $o.namespace; registrationState = $o.registrationState } }
$pApp  = Invoke-Evidence 'N6-provider-app' @('provider', 'show', '--namespace', 'Microsoft.App') { param($o) [pscustomobject]@{ namespace = $o.namespace; registrationState = $o.registrationState } }

# ---- derived inputs for the offline guards ---------------------------------------------------------------------------
$supported = @('microsoft.app/containerapps','microsoft.app/jobs','microsoft.app/managedenvironments','microsoft.managedidentity/userassignedidentities',
  'microsoft.containerregistry/registries','microsoft.keyvault/vaults','microsoft.dbforpostgresql/flexibleservers','microsoft.operationalinsights/workspaces',
  'microsoft.network/virtualnetworks','microsoft.network/privateendpoints','microsoft.network/privatednszones')
$seen = @{}; $inv = @()
foreach ($set in @($res, $vnets, $vnetsAll, $zones, $pes)) {
  foreach ($r in @($set)) {
    if ($r -eq $null -or -not $r.type -or -not $r.name) { continue }
    $k = ([string]$r.type).ToLowerInvariant() + '/' + ([string]$r.name).ToLowerInvariant()
    if ($supported -notcontains ([string]$r.type).ToLowerInvariant() -or $seen.ContainsKey($k)) { continue }
    $seen[$k] = $true; $inv += [pscustomobject]@{ type = $r.type; name = $r.name }
  }
}
if ($res -ne $null) {
  [IO.File]::WriteAllText((Join-Path $outFull 'inventory.json'), (ConvertTo-Json -InputObject ([pscustomobject]@{ resources = @($inv) }) -Depth 5), $utf8)
  Write-Host 'ok   inventory.json (supported types only; for check-deployment-name-collisions.mjs)'
}
if (Test-Path $ProfilePath) {
  $p = Get-Content -Raw -Path $ProfilePath | ConvertFrom-Json
  $planned = @(
    @('Microsoft.ManagedIdentity/userAssignedIdentities', $p.web.webIdentityName),
    @('Microsoft.App/containerApps', $p.web.webAppName),
    @('Microsoft.ManagedIdentity/userAssignedIdentities', $p.worker.workerIdentityName),
    @('Microsoft.App/jobs', $p.worker.workerJobName),
    @('Microsoft.Network/virtualNetworks', $p.network.vnetName),
    @('Microsoft.App/managedEnvironments', $p.network.environmentName),
    @('Microsoft.Network/privateEndpoints', $p.network.privateEndpointName),
    @('Microsoft.Network/privateDnsZones', 'privatelink.postgres.database.azure.com')
  ) | ForEach-Object { [pscustomobject]@{ type = $_[0]; name = $_[1] } }
  [IO.File]::WriteAllText((Join-Path $outFull 'planned.json'), (ConvertTo-Json -InputObject ([pscustomobject]@{ resources = @($planned) }) -Depth 5), $utf8)
  Write-Host 'ok   planned.json (from the cutover profile)'
} else { Write-Host "FAIL planned.json (profile not found: $ProfilePath)" }
if ($acct -ne $null) {
  $envE3 = $script:Json['E3-environment']
  $vals = [pscustomobject]@{ subscriptionId = $acct.id; tenantId = $acct.tenantId; existingEnvironmentDomain = $envE3.domain; note = 'Identifiers only; copy into your LOCAL copy of cutover-profile.json. publicOrigin comes after the network stage.' }
  [IO.File]::WriteAllText((Join-Path $outFull 'profile-values.json'), (ConvertTo-Json -InputObject $vals -Depth 5), $utf8)
  Write-Host 'ok   profile-values.json'
}

# ---- manifest ----------------------------------------------------------------------------------------------------------
$files = Get-ChildItem -Path $outFull -File | Where-Object { $_.Name -ne 'MANIFEST.json' } | Sort-Object Name
$manifest = [pscustomobject]@{
  collectedUtc = (Get-Date).ToUniversalTime().ToString('o')
  results = $script:Results
  files = @($files | ForEach-Object { [pscustomobject]@{ name = $_.Name; bytes = $_.Length; sha256 = (Get-FileHash -Algorithm SHA256 -Path $_.FullName).Hash.ToLowerInvariant() } })
}
[IO.File]::WriteAllText((Join-Path $outFull 'MANIFEST.json'), (ConvertTo-Json -InputObject $manifest -Depth 6), $utf8)
$failed = @($script:Results | Where-Object { $_.Status -ne 'ok' })
Write-Host ''
Write-Host "Evidence: $outFull ($($script:Results.Count - $failed.Count) ok, $($failed.Count) failed)"
Write-Host 'E9 (cost) and N7 (pricing) are manual. Review locally; do not commit or paste files that contain identifiers you consider sensitive.'
Write-Host 'Next (offline): node scripts/azure-data/check-deployment-name-collisions.mjs <dir>/planned.json <dir>/inventory.json'
if ($failed.Count -gt 0) { exit 1 }
