[CmdletBinding()]
param(
  [switch]$OmniRouteOnly,
  [switch]$FreeLLMAPIOnly,
  [ValidateSet('base', 'web', 'cli', 'host')]
  [string]$OmniRouteProfile = 'base'
)
$ErrorActionPreference = 'Stop'

if ($OmniRouteOnly -and $FreeLLMAPIOnly) {
  throw 'Use only one of -OmniRouteOnly or -FreeLLMAPIOnly.'
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw 'Docker Desktop is required and was not found on PATH.'
}
docker info *> $null
if ($LASTEXITCODE -ne 0) {
  throw 'Docker Desktop is installed, but its engine daemon is not running. Start Docker Desktop first.'
}

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

function New-RandomHex([int]$Bytes) {
  $Buf = New-Object Byte[] $Bytes
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($Buf)
  return (-join ($Buf | ForEach-Object { '{0:x2}' -f $_ }))
}

function Ensure-EnvFile([string]$Name, [string]$SourceDir) {
  $EnvFile = Join-Path $SourceDir '.env'
  if (Test-Path $EnvFile) { return }
  $ExampleFile = Join-Path $SourceDir '.env.example'
  if (-not (Test-Path $ExampleFile)) {
    throw "$Name is missing both source/.env and source/.env.example."
  }
  Write-Host "Creating private local $Name source/.env from source/.env.example..."
  if ($Name -eq 'omniroute') {
    $Jwt = New-RandomHex 48
    $ApiKeySecret = New-RandomHex 32
    $StorageKey = New-RandomHex 32
    $Content = Get-Content -LiteralPath $ExampleFile -Raw
    $Content = $Content -replace '(?m)^JWT_SECRET=.*$', "JWT_SECRET=$Jwt"
    $Content = $Content -replace '(?m)^API_KEY_SECRET=.*$', "API_KEY_SECRET=$ApiKeySecret"
    $Content = $Content -replace '(?m)^STORAGE_ENCRYPTION_KEY=.*$', "STORAGE_ENCRYPTION_KEY=$StorageKey"
    $Content = $Content -replace '(?m)^INITIAL_PASSWORD=CHANGEME$', 'INITIAL_PASSWORD='
    Set-Content -LiteralPath $EnvFile -Value $Content -Encoding utf8
  } else {
    $EncKey = New-RandomHex 32
    "ENCRYPTION_KEY=$EncKey`nPORT=3001`nHOST_BIND=127.0.0.1" | Out-File -FilePath $EnvFile -Encoding utf8
  }
}

function Start-OmniRoute {
  $Source = Join-Path $Root 'infrastructure\ai-gateways\omniroute\source'
  $Compose = Join-Path $Source 'docker-compose.yml'
  if (-not (Test-Path $Compose)) {
    throw 'OmniRoute source/docker-compose.yml is absent. Run install-omniroute.ps1 first.'
  }
  Ensure-EnvFile 'omniroute' $Source
  New-Item -ItemType Directory -Force -Path (Join-Path $Source 'data') | Out-Null
  docker compose -f $Compose --profile $OmniRouteProfile up -d
  if ($LASTEXITCODE -ne 0) {
    throw "OmniRoute failed to start (profile '$OmniRouteProfile')."
  }
}

function Start-FreeLLMAPI {
  $Source = Join-Path $Root 'infrastructure\ai-gateways\freellmapi\source'
  $Compose = Join-Path $Source 'docker-compose.yml'
  if (-not (Test-Path $Compose)) {
    throw 'FreeLLMAPI source/docker-compose.yml is absent. Run install-freellmapi.ps1 first.'
  }
  Ensure-EnvFile 'freellmapi' $Source
  docker compose -f $Compose up -d
  if ($LASTEXITCODE -ne 0) {
    throw 'FreeLLMAPI failed to start.'
  }
}

if (-not $FreeLLMAPIOnly) { Start-OmniRoute }
if (-not $OmniRouteOnly) { Start-FreeLLMAPI }
Write-Host 'Services were started with their separate upstream Compose projects. Run check-ai-health.ps1 for verified API status.'
