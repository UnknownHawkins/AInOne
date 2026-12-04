[CmdletBinding()]
param([switch]$Force)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Target = Join-Path $Root 'infrastructure\ai-gateways\omniroute\source'
function Require-Command([string]$Name) { if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) { throw "$Name is required but was not found on PATH." } }
Require-Command git
$Node = (node --version 2>$null); if (-not $Node) { throw 'Node.js 22.22.2 or newer is required by OmniRoute.' }
$Version = [version]($Node.TrimStart('v')); if ($Version -lt [version]'22.22.2') { throw "OmniRoute requires Node.js >= 22.22.2; found $Node." }
if ((Test-Path $Target) -and (Get-ChildItem -Force $Target | Select-Object -First 1)) { if (-not $Force) { throw "Refusing to overwrite existing source at $Target. Use -Force only after manually reviewing it." }; Remove-Item -LiteralPath $Target -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Split-Path $Target) | Out-Null
git clone --depth 1 --single-branch https://github.com/cheaper-inference/OmniRoute.git $Target
if ($LASTEXITCODE -ne 0) { throw "Failed to clone OmniRoute repository." }
foreach ($File in @('docker-compose.yml','.env.example','README.md','LICENSE')) { $source = Join-Path $Target $File; $destination = Join-Path (Split-Path $Target) $File; if ((Test-Path $source) -and (-not (Test-Path $destination))) { Copy-Item -LiteralPath $source -Destination $destination } }
Write-Host "Installed official OmniRoute source at $Target"
Write-Host 'Review source/README.md and source/.env.example before creating source/.env. This script never downloads or executes a remote shell installer.'
