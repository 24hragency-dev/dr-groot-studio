param([switch]$Disable,[switch]$Development)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($PSScriptRoot)
$Development=$Development -or (!(Test-Path -LiteralPath (Join-Path $root 'studio.config.json')) -and (Test-Path -LiteralPath (Join-Path $root 'service-runtime.json')))
$hash=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant()))).Replace('-','').Substring(0,12)
$taskName=if($Development){'DR Groot Studio - Start local services'}else{"DR Groot Studio - $hash"}
New-Item -ItemType Directory -Path (Join-Path $root 'work') -Force|Out-Null
$preferences=Join-Path $root 'work\startup-preferences.json'
if($Disable){@{enabled=$false}|ConvertTo-Json|Set-Content -LiteralPath $preferences -Encoding UTF8;Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue;Write-Host 'Automatic startup disabled for this copy.';exit}
$script=Join-Path $root 'Run Studio.ps1'
if(!(Test-Path -LiteralPath $script)){throw 'Run Studio.ps1 is missing. Repair this installation first.'}
$user=[Security.Principal.WindowsIdentity]::GetCurrent().Name
$action=New-ScheduledTaskAction -Execute "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$script+'" -AutoStart') -WorkingDirectory $root
$trigger=New-ScheduledTaskTrigger -AtLogOn -User $user
$trigger.Delay='PT20S'
$principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'DR Groot starts after Windows sign-in and independently recovers local services. No password is stored.' -Force|Out-Null
@{enabled=$true}|ConvertTo-Json|Set-Content -LiteralPath $preferences -Encoding UTF8
Write-Host 'Automatic startup enabled after Windows sign-in. Keep this folder in place. Details: work\startup.log and work\startup-status.json.'
