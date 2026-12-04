param([string]$StageFolder,[switch]$Confirmed,[switch]$Restart)
& (Join-Path $PSScriptRoot 'Apply Release Update.ps1') @PSBoundParameters
