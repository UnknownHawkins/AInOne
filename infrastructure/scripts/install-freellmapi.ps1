[CmdletBinding()]
param([switch]$Force)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Target = Join-Path $Root 'infrastructure\ai-gateways\freellmapi\source'
function Require-Command([string]$Name) { if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) { throw "$Name is required but was not found on PATH." } }
Require-Command git
$Node = (node --version 2>$null); if (-not $Node) { throw 'Node.js 20 or newer is required by FreeLLMAPI.' }
$Version = [version]($Node.TrimStart('v')); if ($Version -lt [version]'20.0.0') { throw "FreeLLMAPI requires Node.js >= 20; found $Node." }
if ((Test-Path $Target) -and (Get-ChildItem -Force $Target | Select-Object -First 1)) { if (-not $Force) { throw "Refusing to overwrite existing source at $Target. Use -Force only after manually reviewing it." }; Remove-Item -LiteralPath $Target -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Split-Path $Target) | Out-Null
# The project's curl installer is intentionally not executed: clone gives a reviewable, complete original repository.
git clone https://github.com/tashfeenahmed/freellmapi.git $Target
if ($LASTEXITCODE -ne 0) { throw "Failed to clone FreeLLMAPI repository." }
foreach ($File in @('docker-compose.yml','.env.example','README.md','LICENSE')) { $source = Join-Path $Target $File; $destination = Join-Path (Split-Path $Target) $File; if ((Test-Path $source) -and (-not (Test-Path $destination))) { Copy-Item -LiteralPath $source -Destination $destination } }
if (-not (Test-Path (Join-Path $Target 'docs\en\install\01-install.md'))) { Write-Warning 'Expected FreeLLMAPI installation documentation was not found; inspect the checked-out revision before startup.' }
Write-Host "Installed official FreeLLMAPI source at $Target"
Write-Host 'FreeLLMAPI is private, local, and for personal experimentation only. Do not publish this service or share one account across customers.'
