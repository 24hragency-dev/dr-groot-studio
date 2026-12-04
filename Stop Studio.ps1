$ErrorActionPreference='Stop'
New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot 'work') -Force|Out-Null
Set-Content -LiteralPath (Join-Path $PSScriptRoot 'work\studio-stop.request') -Value 'User requested stop'
Start-Sleep -Seconds 2
$record=Join-Path $PSScriptRoot 'work\processes.json'
if(!(Test-Path -LiteralPath $record)){Write-Host 'No services started by this copy are recorded.';exit}
$entries=Get-Content -LiteralPath $record -Raw -Encoding UTF8|ConvertFrom-Json
foreach($entry in $entries){
 $process=Get-CimInstance Win32_Process -Filter "ProcessId = $($entry.id)" -ErrorAction SilentlyContinue
 if($process -and $process.Name -eq 'node.exe' -and $process.CommandLine.Contains([string]$entry.script)){
  foreach($child in @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($entry.id)"|Where-Object {$_.CommandLine -like '*telegram_bridge.ps1*'})){Stop-Process -Id $child.ProcessId -ErrorAction SilentlyContinue}
  $running=Get-Process -Id $entry.id -ErrorAction SilentlyContinue
  Stop-Process -Id $entry.id -ErrorAction SilentlyContinue
  if($running){$running.WaitForExit(5000)|Out-Null}
 }
}
Write-Host 'This copy''s studio services are stopped. Other apps, models and files are retained.'
