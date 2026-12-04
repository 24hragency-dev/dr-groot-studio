param([switch]$Download)
$ErrorActionPreference='Stop'
$config=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'studio.config.json') -Raw|ConvertFrom-Json
$argsList=@((Join-Path $PSScriptRoot 'check-updates.mjs'));if($Download){$argsList+='--download'}
& $config.node @argsList
if($LASTEXITCODE -ne 0){throw 'Update check failed. Read the message above.'}
if(!$Download -and (Read-Host 'Type DOWNLOAD to download and verify the latest available update') -ceq 'DOWNLOAD'){& $config.node (Join-Path $PSScriptRoot 'check-updates.mjs') --download}
