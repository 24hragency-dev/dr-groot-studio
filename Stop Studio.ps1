$ErrorActionPreference='Stop'
$record=Join-Path $PSScriptRoot 'work\processes.json'
if(!(Test-Path -LiteralPath $record)){Write-Host 'No services started by this copy are recorded.';exit}
$entries=@(Get-Content -LiteralPath $record -Raw -Encoding UTF8|ConvertFrom-Json)
foreach($entry in $entries){
 $process=Get-CimInstance Win32_Process -Filter "ProcessId = $($entry.id)" -ErrorAction SilentlyContinue
 if($process -and $process.Name -eq 'node.exe' -and $process.CommandLine.Contains([string]$entry.script)){
  foreach($child in @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($entry.id)"|Where-Object {$_.CommandLine -like '*telegram_bridge.ps1*'})){Stop-Process -Id $child.ProcessId -ErrorAction SilentlyContinue}
  Stop-Process -Id $entry.id -ErrorAction SilentlyContinue
 }
}
Write-Host 'This copy''s studio services are stopped. Other apps, models and files are retained.'
