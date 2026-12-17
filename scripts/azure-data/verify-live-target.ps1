<#
 Operational verification stage R11 (founder-run, after verify-schema-011.sql). Records, in ONE file, the authenticated target
 PostgreSQL server identity, the worker/web principal mapping, database isolation facts and the SHA-256 of the schema evidence.
 Read-only: every az call is show/list; the database session is READ ONLY and runs only catalog queries. Writes outside the repo only.
 Fails closed: if pgaadauth_list_principals is unavailable or ambiguous, no evidence file is written.
 Usage: pwsh -File verify-live-target.ps1 -ProfilePath <profile.json> -SchemaEvidence <schema-011-evidence.json> -OutFile <live-target-evidence.json>
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$ProfilePath,
  [Parameter(Mandatory)][string]$SchemaEvidence,
  [Parameter(Mandatory)][string]$OutFile
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = (Resolve-Path (Join-Path $here '..\..')).Path
$outFull = [IO.Path]::GetFullPath($OutFile)
if ($outFull.StartsWith($repo + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Refusing to write evidence inside the repository: $outFull" }
$p = Get-Content -Raw -LiteralPath $ProfilePath | ConvertFrom-Json
# Resolve the az program itself: PowerShell function names are case-insensitive and take precedence over programs, so a
# bare `& az` inside the Az helper below would call the helper again ("call depth overflow", Gate 020A, 2026-12-16).
$azExe = (Get-Command az -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
function Az([string[]]$a) { $o = & $azExe @a --only-show-errors -o json 2>&1; if ($LASTEXITCODE -ne 0) { throw "az $($a[0..3] -join ' ') failed: $o" }; ($o -join "`n") | ConvertFrom-Json }

$acct = Az @('account','show')
if ($acct.id -ne $p.subscriptionId -or $acct.tenantId -ne $p.tenantId) { throw "az is signed in to a different subscription/tenant than the profile" }
$rg = $p.resourceGroup; $srvName = $p.existing.postgresServerName
$srv = Az @('postgres','flexible-server','show','-g',$rg,'-n',$srvName)
# Current az names the server with --server-name here; `-n` is rejected ("unrecognized arguments", Gate 020A, 2026-12-16).
$fw = @(Az @('postgres','flexible-server','firewall-rule','list','-g',$rg,'--server-name',$srvName))
$w = Az @('identity','show','-g',$rg,'-n',$p.worker.workerIdentityName)
$web = Az @('identity','show','-g',$rg,'-n',$p.web.webIdentityName)
$entra = if ($srv.authConfig.activeDirectoryAuth) { [string]$srv.authConfig.activeDirectoryAuth } else { 'Unknown' }

# Entra token for the signed-in founder (an Entra admin on the server). Held in the process environment only; never written.
$tok = (& $azExe account get-access-token --resource-type oss-rdbms --query accessToken -o tsv --only-show-errors)
if ($LASTEXITCODE -ne 0 -or -not $tok) { throw "could not obtain an Entra token for PostgreSQL" }
# The PostgreSQL user must be the server's Entra admin principal name, which for a guest account differs from
# `az account show` user.name (for example name_domain#EXT#@tenant.onmicrosoft.com). Select the admin whose object ID is the
# signed-in user's; fail closed if there is not exactly one.
$me = Az @('ad','signed-in-user','show')
$admins = @(Az @('postgres','flexible-server','microsoft-entra-admin','list','-g',$rg,'--server-name',$srvName))
$mine = @($admins | Where-Object { $_.objectId -and $_.objectId -eq $me.id })
if ($mine.Count -ne 1 -or -not $mine[0].principalName) { throw "the signed-in user is not exactly one Entra admin on $srvName (found $($mine.Count)); cannot connect (fail closed)" }
$adminUser = [string]$mine[0].principalName
# verify-full always. Roots: the caller's PGSSLROOTCERT if set (a PEM file), else 'system' (libpq 16+). On Windows, libpq's
# OpenSSL does not read the Windows certificate store, so 'system' fails ("certificate verify failed", Gate 020A, 2026-12-16):
# pass the trusted roots as a PEM file in PGSSLROOTCERT there. The mode is never relaxed.
$rootCert = if ($env:PGSSLROOTCERT) { $env:PGSSLROOTCERT } else { 'system' }
if ($rootCert -ne 'system' -and -not (Test-Path -LiteralPath $rootCert -PathType Leaf)) { throw "PGSSLROOTCERT file not found: $rootCert" }
$env:PGPASSWORD = $tok; $env:PGSSLMODE = 'verify-full'; $env:PGSSLROOTCERT = $rootCert; $env:PGOPTIONS = '-c default_transaction_read_only=on'
try {
  $conn = @('-X','-q','-v','ON_ERROR_STOP=1','-At','-h',$p.database.host,'-U',$adminUser,'-d',$p.database.name)
  $factsLine = (& psql @conn -f (Join-Path $here 'verify-live-target.sql')) -join ''
  if ($LASTEXITCODE -ne 0) { throw "verify-live-target.sql failed" }
  $facts = $factsLine | ConvertFrom-Json
  # pgaadauth_list_principals(isadminvalue boolean) exists only in the server's `postgres` database (Azure installs the pgaadauth
  # functions there), not in the application database: verified on pg-cbc-prod-cc-001, Gate 020A, 2026-12-16. It returns
  # rolname, principaltype, objectid, tenantid, ismfa, isadmin. Same read-only session settings; any failure or ambiguity aborts.
  $connMap = @('-X','-q','-v','ON_ERROR_STOP=1','-At','-h',$p.database.host,'-U',$adminUser,'-d','postgres')
  $mapSql = "SELECT json_agg(t)::text FROM pgaadauth_list_principals(false) t"
  $mapRaw = (& psql @connMap -c $mapSql) -join ''
  if ($LASTEXITCODE -ne 0 -or -not $mapRaw) { throw "pgaadauth_list_principals unavailable: cannot verify worker principal mapping (fail closed)" }
  $rows = @($mapRaw | ConvertFrom-Json)
} finally { Remove-Item Env:PGPASSWORD, Env:PGSSLMODE, Env:PGSSLROOTCERT, Env:PGOPTIONS -ErrorAction SilentlyContinue }
function Ids([string]$role) {
  $m = @($rows | Where-Object { ($_.rolname, $_.name, $_.principalName, $_.role | Where-Object { $_ }) -contains $role })
  @($m | ForEach-Object { ($_.objectId, $_.objectid, $_.object_id, $_.principalid | Where-Object { $_ })[0] } | Where-Object { $_ })
}
$wIds = @(Ids 'cbc_worker'); $aIds = @(Ids 'cbc_app')
if ($wIds.Count -ne 1 -or $aIds.Count -ne 1) { throw "could not read exactly one object ID each for cbc_worker ($($wIds.Count)) and cbc_app ($($aIds.Count)); column names may differ (fail closed)" }

$schemaSha = (Get-FileHash -Algorithm SHA256 -LiteralPath $SchemaEvidence).Hash.ToLower()
$rec = [ordered]@{
  schema = 'cbc.live-target-evidence.v1'
  collectedUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  schemaEvidenceSha256 = $schemaSha
  server = [ordered]@{ resourceId = $srv.id; fqdn = $srv.fullyQualifiedDomainName; state = $srv.state; activeDirectoryAuth = $entra
    firewallRules = @($fw | ForEach-Object { [ordered]@{ name = $_.name; startIpAddress = $_.startIpAddress; endIpAddress = $_.endIpAddress } }) }
  connection = [ordered]@{ host = $p.database.host; sslmode = 'verify-full' }
  database = $facts
  identities = [ordered]@{ worker = [ordered]@{ name = $w.name; principalId = $w.principalId }; web = [ordered]@{ name = $web.name; principalId = $web.principalId } }
  mapping = [ordered]@{ worker = [ordered]@{ role = 'cbc_worker'; objectIds = $wIds }; web = [ordered]@{ role = 'cbc_app'; objectIds = $aIds } }
}
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $outFull) | Out-Null
[IO.File]::WriteAllText($outFull, ($rec | ConvertTo-Json -Depth 8 -Compress), (New-Object Text.UTF8Encoding($false)))
Write-Host "wrote $outFull"
Write-Host "Validate: node scripts/azure-data/check-live-target-evidence.mjs --profile <profile> --evidence $outFull --schema-evidence $SchemaEvidence"
