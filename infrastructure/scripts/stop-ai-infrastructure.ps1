[CmdletBinding()]
param(
  [ValidateSet('base', 'web', 'cli', 'host')]
  [string]$OmniRouteProfile = 'base'
)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw 'Docker Desktop is required and was not found on PATH.'
}
docker info *> $null
if ($LASTEXITCODE -ne 0) {
  throw 'Docker Desktop is installed, but its engine daemon is not running.'
}
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

$OmniCompose = Join-Path $Root 'infrastructure\ai-gateways\omniroute\source\docker-compose.yml'
if (Test-Path $OmniCompose) {
  docker compose -f $OmniCompose --profile $OmniRouteProfile down
  if ($LASTEXITCODE -ne 0) { throw 'omniroute did not stop cleanly.' }
}

$FreeCompose = Join-Path $Root 'infrastructure\ai-gateways\freellmapi\source\docker-compose.yml'
if (Test-Path $FreeCompose) {
  docker compose -f $FreeCompose down
  if ($LASTEXITCODE -ne 0) { throw 'freellmapi did not stop cleanly.' }
}

Write-Host 'AI infrastructure stopped. Named volumes and local data were retained.'
