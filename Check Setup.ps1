$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$configFile=Join-Path $PSScriptRoot 'studio.config.json'
if(!(Test-Path -LiteralPath $configFile)){throw 'Run Setup Studio.cmd first.'}
$settings=Get-Content -LiteralPath $configFile -Raw -Encoding UTF8|ConvertFrom-Json
& $settings.node (Join-Path $PSScriptRoot 'check-setup.mjs')
if($LASTEXITCODE -ne 0){throw 'One or more requirements are missing. Read the report above and START HERE.html.'}
