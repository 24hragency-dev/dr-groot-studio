param([switch]$Background)
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$stopFile=Join-Path $root 'work\studio-stop.request'
if(Test-Path -LiteralPath $stopFile){Remove-Item -LiteralPath $stopFile -Force}
$script=Join-Path $root 'Run Studio.ps1'
$existing=@(Get-CimInstance Win32_Process|Where-Object {$_.Name -eq 'powershell.exe' -and $_.CommandLine -and $_.CommandLine.Contains($script)})
if(!$existing.Count){Start-Process -FilePath "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList @('-NoProfile','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',('"'+$script+'"')) -WorkingDirectory $root -WindowStyle Hidden|Out-Null}
if(!$Background){Start-Process 'http://127.0.0.1:8788/'}
Write-Host 'Studio is starting. Models may take a minute; the dashboard starts independently. Startup details are in work\startup.log and work\startup-status.json.'
