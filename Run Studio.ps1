param([switch]$Once,[switch]$TestMode,[switch]$AutoStart)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($PSScriptRoot)
$work=Join-Path $root 'work'
New-Item -ItemType Directory -Path $work -Force|Out-Null
$configFile=Join-Path $root 'studio.config.json'
if(!(Test-Path -LiteralPath $configFile)){$configFile=Join-Path $root 'service-runtime.json'}
$settings=Get-Content -LiteralPath $configFile -Raw -Encoding UTF8|ConvertFrom-Json
$hash=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant()))).Replace('-','').Substring(0,20)
$mutex=[Threading.Mutex]::new($false,"Local\DRGroot-$hash")
try{$owned=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owned=$true}
if(!$owned){$mutex.Dispose();exit 0}
$stopFile=Join-Path $work 'studio-stop.request'
if($AutoStart -and (Test-Path -LiteralPath $stopFile)){Remove-Item -LiteralPath $stopFile -Force}
$log=Join-Path $work 'startup.log'
function Log([string]$text){Add-Content -LiteralPath $log -Value ([DateTime]::UtcNow.ToString('o')+' '+$text)}
function Probe([string]$url){try{Invoke-RestMethod -Uri $url -TimeoutSec 3 -ErrorAction Stop|Out-Null;return $true}catch{return $false}}
function SaveStatus($value){$temp=Join-Path $work ('startup-status-'+[guid]::NewGuid().ToString('N')+'.tmp');$value|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $temp -Encoding UTF8;Move-Item -LiteralPath $temp -Destination (Join-Path $work 'startup-status.json') -Force}
$attempts=@{}
try{
 Log 'Supervisor started; independent services will be checked every 15 seconds.'
 do{
  if(Test-Path -LiteralPath $stopFile){break}
  $processes=@(Get-CimInstance Win32_Process -ErrorAction Stop)
  $states=@();$entries=@()
  $enginesReady=$TestMode.IsPresent
  if(!$TestMode){
   foreach($engine in @(@{key='ollama';url='http://127.0.0.1:11434/api/tags';args=@('serve')},@{key='dubStudio';url='http://127.0.0.1:8793/setup/status';args=@()})){
    $exe=[string]$settings.($engine.key);$ready=Probe $engine.url
    if(!$ready){
     $existing=@($processes|Where-Object {$_.ExecutablePath -and $_.ExecutablePath -ieq $exe})
     if(!$existing.Count -and $exe -and (Test-Path -LiteralPath $exe) -and (!$attempts.ContainsKey($engine.key) -or ((Get-Date)-$attempts[$engine.key]).TotalSeconds -gt 60)){
      try{$launchOptions=@{FilePath=$exe;WindowStyle='Hidden';PassThru=$true};if($engine.args.Count){$launchOptions.ArgumentList=$engine.args};Start-Process @launchOptions|Out-Null;$attempts[$engine.key]=Get-Date;Log ($engine.key+' launch requested')}catch{Log ($engine.key+' could not launch: '+$_.Exception.Message)}
     }
    }
    $states+=@{service=$engine.key;state=$(if($ready){'ready'}elseif(!$exe -or !(Test-Path -LiteralPath $exe)){'missing - rerun Setup Studio.cmd'}else{'starting or unavailable - see startup.log'})}
   }
   $enginesReady=(Probe 'http://127.0.0.1:11434/api/tags') -and (Probe 'http://127.0.0.1:8793/setup/status')
  }
  $envFile=if($settings.envFile){[string]$settings.envFile}else{Join-Path $root 'config\telegram.env'}
  $workerReady=$enginesReady -and ($TestMode -or (Test-Path -LiteralPath $envFile))
  $services=@(@{name='dashboard';file='local_video_pipeline\dashboard_server.mjs';ready=$true},@{name='worker';file='standalone_video_service.mjs';ready=$workerReady})
  $remoteFile=Join-Path $root 'local_video_pipeline\remote-tunnel.json'
  if(Test-Path -LiteralPath $remoteFile){$remote=Get-Content -LiteralPath $remoteFile -Raw|ConvertFrom-Json;if($remote.enabled -eq $true){$services+=@{name='gateway';file='local_video_pipeline\remote_gateway.mjs';ready=$true};$services+=@{name='tunnel';file='local_video_pipeline\remote_tunnel.mjs';ready=$true}}}
  foreach($service in $services){
   $scriptFile=Join-Path $root $service.file
   $matching=@($processes|Where-Object {$_.Name -eq 'node.exe' -and $_.CommandLine -and $_.CommandLine.Contains($scriptFile)})
   if(!$TestMode -and $matching.Count){
    $stale=$false
    if($service.name -eq 'worker'){
     $beat=Join-Path $root 'local_video_pipeline\standalone-heartbeat.txt'
     $aged=@($matching|Where-Object {$_.CreationDate -and ((Get-Date)-$_.CreationDate).TotalSeconds -gt 180})
     $stale=$aged.Count -gt 0 -and (!(Test-Path -LiteralPath $beat) -or ((Get-Date)-(Get-Item -LiteralPath $beat).LastWriteTime).TotalSeconds -gt 180)
    }
    if($service.name -in @('dashboard','gateway')){
     $port=if($service.name -eq 'dashboard'){8788}else{8789}
     $url=if($service.name -eq 'dashboard'){"http://127.0.0.1:$port/api/studio/updates/status"}else{"http://127.0.0.1:$port/auth/login"}
     $aged=@($matching|Where-Object {$_.CreationDate -and ((Get-Date)-$_.CreationDate).TotalSeconds -gt 90})
     $stale=$aged.Count -gt 0 -and !(Probe $url)
    }
    if($stale){foreach($p in $matching){Stop-Process -Id $p.ProcessId -ErrorAction SilentlyContinue};Log ($service.name+' stopped responding; restarting');$matching=@()}
   }
   if(!$matching.Count -and $service.ready -and (!$attempts.ContainsKey($service.name) -or ((Get-Date)-$attempts[$service.name]).TotalSeconds -gt 30)){
    $attempts[$service.name]=Get-Date
    try{
     $stamp=[DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')
     $p=Start-Process -FilePath $settings.node -ArgumentList @(('"'+$scriptFile+'"')) -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $work ($service.name+'-'+$stamp+'.log')) -RedirectStandardError (Join-Path $work ($service.name+'-'+$stamp+'.err.log'))
     $matching=@(@{ProcessId=$p.Id});Log ($service.name+' launched, PID '+$p.Id)
    }catch{Log ($service.name+' launch failed: '+$_.Exception.Message)}
   }
   foreach($p in $matching){$entries+=@{id=$p.ProcessId;script=$scriptFile}}
   $states+=@{service=$service.name;state=$(if($matching.Count){'running'}elseif(!$service.ready){'waiting for local engines or Telegram setup'}else{'failed - see startup.log'});pids=@($matching|ForEach-Object {$_.ProcessId})}
  }
  $entries|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $work 'processes.json') -Encoding UTF8
  SaveStatus @{updatedAt=[DateTime]::UtcNow.ToString('o');supervisorPid=$PID;services=$states}
  if(!$Once){for($tick=0;$tick -lt 30;$tick++){if(Test-Path -LiteralPath $stopFile){break};Start-Sleep -Milliseconds 500}}
 }while(!$Once)
}catch{Log ('Supervisor failed: '+$_.Exception.Message);throw}finally{Log 'Supervisor stopped';$mutex.ReleaseMutex();$mutex.Dispose()}
