param(
  [Parameter(Mandatory = $true)][string]$Folder,
  [string]$PgBin = $(if ($env:PG_BIN) { $env:PG_BIN } else { 'C:\pgsql\bin' })
)
# Usage (from the project folder):
#   powershell -ExecutionPolicy Bypass -File scripts\backup-db.ps1 -Folder production-backup-YYYY-MM-DD
# Needs PostgreSQL 17 client tools (pg_dump, pg_dumpall) in $PgBin or $env:PG_BIN.
# Dumps roles, schema and data (plain SQL) plus a single-file custom-format dump (full.dump)
# from the Supabase DB in .env.local into $Folder, with SHA-256 sums for every file.
# pg_dump warnings go to stderr; native stderr must not be treated as a terminating error,
# so success is judged by $LASTEXITCODE only.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root $Folder
$bin = $PgBin
$line = Get-Content (Join-Path $root '.env.local') | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1
$url = ($line -replace '^DATABASE_URL=', '').Trim().Trim('"').Trim("'")
if (-not $url) { throw 'DATABASE_URL missing' }
$env:PGSSLMODE = 'verify-full'
$env:PGSSLROOTCERT = Join-Path $root '.local-certs\prod-ca-2021.crt'
if (-not (Test-Path $env:PGSSLROOTCERT)) { throw 'CA cert missing' }
if (Test-Path $out) { throw "$out already exists" }
New-Item -ItemType Directory $out | Out-Null

function Invoke-Native([string]$exe, [string[]]$arguments, [string]$label) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $exe @arguments 2>&1 | Where-Object { $_ -notmatch 'circular foreign-key|^pg_dump: (detail|hint):' } | ForEach-Object { "$_" } }
  finally { $ErrorActionPreference = $previous }
  if ($LASTEXITCODE -ne 0) { throw "$label failed ($LASTEXITCODE)" }
}

Invoke-Native "$bin\pg_dumpall.exe" @("--dbname=$url", '--roles-only', '--no-role-passwords', "--file=$out\roles.sql") 'roles dump'
Invoke-Native "$bin\pg_dump.exe" @("--dbname=$url", '--schema-only', "--file=$out\schema.sql") 'schema dump'
Invoke-Native "$bin\pg_dump.exe" @("--dbname=$url", '--data-only', "--file=$out\data.sql") 'data dump'
# Single-file custom-format dump (schema + data). pg_restore orders it correctly on its own:
# data before triggers/foreign keys and NOT VALID checks after the data, so it is the
# preferred file to restore from (see Claude outputs/GO-LIVE.md section 4).
Invoke-Native "$bin\pg_dump.exe" @("--dbname=$url", '--format=custom', "--file=$out\full.dump") 'custom-format dump'
Invoke-Native "$bin\pg_restore.exe" @('--list', "$out\full.dump", "--file=$out\full.dump.toc.txt") 'custom-format dump check'
Remove-Item "$out\full.dump.toc.txt"

Push-Location $out
Get-ChildItem *.sql, *.dump | ForEach-Object { "$((Get-FileHash $_.Name -Algorithm SHA256).Hash.ToLower())  $($_.Name)" } | Set-Content SHA256SUMS.txt -Encoding ascii
Pop-Location
'backup done'
