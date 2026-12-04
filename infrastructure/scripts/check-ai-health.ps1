[CmdletBinding()]
param(
  [string]$OmniRouteUrl = 'http://localhost:20128/v1',
  [string]$FreeLLMAPIUrl = 'http://localhost:3001/v1',
  [string]$OmniRouteApiKey = $env:OMNIROUTE_API_KEY,
  [string]$FreeLLMAPIKey = $env:FREELLMAPI_API_KEY
)
$ErrorActionPreference = 'Continue'

function Get-Origin([string]$BaseUrl) {
  $Uri = [Uri]$BaseUrl
  return "$($Uri.Scheme)://$($Uri.Authority)"
}

function Test-Gateway([string]$Name, [string]$Url, [string]$HealthPath, [string]$Key) {
  $Origin = Get-Origin $Url
  $LivenessOk = $false
  $LivenessDetail = ''
  try {
    $Ping = Invoke-WebRequest -Uri "$Origin$HealthPath" -TimeoutSec 10 -UseBasicParsing
    $LivenessOk = ($Ping.StatusCode -ge 200 -and $Ping.StatusCode -lt 300)
    $LivenessDetail = "$HealthPath HTTP $($Ping.StatusCode)"
  } catch {
    $LivenessDetail = "$HealthPath failed: $($_.Exception.Message)"
  }

  $Headers = @{}
  if ($Key) { $Headers.Authorization = "Bearer $Key" }
  try {
    $Response = Invoke-WebRequest -Uri "$($Url.TrimEnd('/'))/models" -Headers $Headers -TimeoutSec 15 -UseBasicParsing
    $Count = (($Response.Content | ConvertFrom-Json).data | Measure-Object).Count
    return [pscustomobject]@{
      Gateway    = $Name
      Status     = 'healthy'
      Liveness   = $LivenessDetail
      HttpStatus = $Response.StatusCode
      Models     = $Count
      Detail     = 'OpenAI-compatible /v1/models responded'
    }
  } catch {
    $Status = if ($LivenessOk -and -not $Key) { 'degraded (auth key needed for /v1/models)' } else { 'unhealthy' }
    return [pscustomobject]@{
      Gateway    = $Name
      Status     = $Status
      Liveness   = $LivenessDetail
      HttpStatus = $null
      Models     = $null
      Detail     = $_.Exception.Message
    }
  }
}

$Results = @(
  Test-Gateway 'omniroute' $OmniRouteUrl '/api/health' $OmniRouteApiKey
  Test-Gateway 'freellmapi (experimental/local only)' $FreeLLMAPIUrl '/api/ping' $FreeLLMAPIKey
)
$Results | Format-Table -AutoSize
if (($Results | Where-Object { $_.Status -eq 'unhealthy' }).Count -gt 0) { exit 1 }
