$ErrorActionPreference='Stop'
& (Join-Path $PSScriptRoot 'Check Setup.ps1')
$settings=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'studio.config.json') -Raw -Encoding UTF8|ConvertFrom-Json
Write-Host 'Start Studio first. This creates a short private local test job and stops at preview approval; nothing is posted.'
$file=(Read-Host 'Path to a video you own or may use for this local test').Trim('"')
if(!(Test-Path -LiteralPath $file)){throw 'Video file was not found'}
& $settings.node (Join-Path $PSScriptRoot 'validate-installation.mjs') $file
if($LASTEXITCODE -ne 0){throw 'Validation did not pass. Share outputs\new-pc-validation.json for diagnosis; it excludes account tokens.'}
