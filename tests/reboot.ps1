$ErrorActionPreference='Stop'
$base=Join-Path (Get-Location).Path ('work\Boot recovery test '+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path (Join-Path $base 'local_video_pipeline') -Force|Out-Null
$templates=if(Test-Path -LiteralPath 'tools/distribution/templates/Run Studio.ps1'){'tools/distribution/templates'}else{(Get-Location).Path}
foreach($name in @('Run Studio.ps1','Stop Studio.ps1')){Copy-Item -LiteralPath (Join-Path $templates $name) -Destination (Join-Path $base $name)}
@{node=(Get-Command node.exe).Source}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $base 'studio.config.json') -Encoding UTF8
[IO.File]::WriteAllText((Join-Path $base 'local_video_pipeline\dashboard_server.mjs'),"import http from 'node:http';http.createServer((q,s)=>s.end('fixture')).listen(8897,'127.0.0.1');")
[IO.File]::WriteAllText((Join-Path $base 'standalone_video_service.mjs'),"setInterval(()=>{},1000);")
function Snapshot{Get-Content -LiteralPath (Join-Path $base 'work\startup-status.json') -Raw|ConvertFrom-Json}
function Check($condition,[string]$message){if(!$condition){throw $message};Write-Output ('PASS '+$message)}
try{
 & (Join-Path $base 'Run Studio.ps1') -Once -TestMode
 $first=Snapshot
 $dashboard=@($first.services|Where-Object service -eq 'dashboard').pids[0]
 $worker=@($first.services|Where-Object service -eq 'worker').pids[0]
 Check ($dashboard -and $worker) 'Cold-start launches dashboard and worker from a folder with spaces'
 Stop-Process -Id $worker
 Start-Sleep -Milliseconds 400
 & (Join-Path $base 'Run Studio.ps1') -Once -TestMode
 $second=Snapshot
 $worker2=@($second.services|Where-Object service -eq 'worker').pids[0]
 Check ($worker2 -ne $worker) 'Worker restarts even while the dashboard remains running'
 Check (@($second.services|Where-Object service -eq 'dashboard').pids[0] -eq $dashboard) 'Recovery adopts the existing dashboard without duplicates'
 & (Join-Path $base 'Stop Studio.ps1')
 & (Join-Path $base 'Run Studio.ps1') -Once -TestMode
 Check (!(Get-Process -Id $worker2 -ErrorAction SilentlyContinue)) 'Manual stop stays stopped until explicit start or Windows sign-in'
 & (Join-Path $base 'Run Studio.ps1') -Once -TestMode -AutoStart
 $third=Snapshot
 Check (@($third.services|Where-Object service -eq 'worker').pids[0] -ne $worker2) 'Windows sign-in clears an old stop request and recovers the app'
 $runScript=Join-Path $base 'Run Studio.ps1'
 $supervisor=Start-Process powershell.exe -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"'+$runScript+'"'),'-TestMode') -WindowStyle Hidden -PassThru
 Start-Sleep -Seconds 2
 & $runScript -Once -TestMode
 $owned=@(Get-CimInstance Win32_Process|Where-Object {$_.Name -eq 'node.exe' -and $_.CommandLine -and $_.CommandLine.Contains($base)})
 Check ($owned.Count -eq 2) 'Concurrent startup attempts do not create duplicate workers'
}finally{
 Set-Content -LiteralPath (Join-Path $base 'work\studio-stop.request') -Value 'fixture cleanup'
 if($supervisor){$supervisor.WaitForExit(5000)|Out-Null}
 foreach($p in @(Get-CimInstance Win32_Process|Where-Object {$_.Name -eq 'node.exe' -and $_.CommandLine -and $_.CommandLine.Contains($base)})){Stop-Process -Id $p.ProcessId -ErrorAction SilentlyContinue}
}
