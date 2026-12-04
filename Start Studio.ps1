param([switch]$Background)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$settings=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'studio.config.json') -Raw -Encoding UTF8|ConvertFrom-Json
$client=[Net.Sockets.TcpClient]::new()
try{$client.Connect('127.0.0.1',8788);$occupied=$true}catch{$occupied=$false}finally{$client.Dispose()}
if($occupied){if(!$Background){Start-Process 'http://127.0.0.1:8788/'};throw 'Port 8788 is already in use. The existing app was opened; no extra worker was started.'}
function Probe([string]$url){try{Invoke-RestMethod -Uri $url -TimeoutSec 3}catch{$null}}
if(!(Probe 'http://127.0.0.1:11434/api/tags')){
 if(!$settings.ollama -or !(Test-Path -LiteralPath $settings.ollama)){throw 'Ollama is not running. Rerun Setup Studio.cmd to repair its path.'}
 Start-Process -FilePath $settings.ollama -ArgumentList 'serve' -WindowStyle Hidden
}
if(!(Probe 'http://127.0.0.1:8793/setup/status')){Start-Process -FilePath $settings.dubStudio -WindowStyle Hidden}
for($i=0;$i -lt 60;$i++){if((Probe 'http://127.0.0.1:11434/api/tags') -and (Probe 'http://127.0.0.1:8793/setup/status')){break};Start-Sleep -Seconds 2}
& (Join-Path $PSScriptRoot 'Check Setup.ps1')
foreach($name in @('work','outputs','local_video_pipeline\jobs','local_video_pipeline\previews')){New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot $name) -Force|Out-Null}
$script:started=@()
try{
 foreach($relative in @('local_video_pipeline\dashboard_server.mjs','standalone_video_service.mjs')){
  $scriptFile=Join-Path $PSScriptRoot $relative
  $stem=[IO.Path]::GetFileNameWithoutExtension($relative)
  $process=Start-Process -FilePath $settings.node -ArgumentList @(('"'+$scriptFile+'"')) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $PSScriptRoot "work\$stem.log") -RedirectStandardError (Join-Path $PSScriptRoot "work\$stem.err.log")
  $script:started+=@{id=$process.Id;script=$scriptFile}
 }
 $script:started|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $PSScriptRoot 'work\processes.json') -Encoding UTF8
 Start-Sleep -Seconds 3
 foreach($entry in $script:started){if(!(Get-Process -Id $entry.id -ErrorAction SilentlyContinue)){throw 'A service stopped during startup. Check the work folder logs.'}}
 if(!$Background){Start-Process 'http://127.0.0.1:8788/'}
 Write-Host 'Studio is running. Leave the PC awake for Telegram editing. Use Stop Studio.cmd before shutting down.'
}catch{foreach($entry in $script:started){Stop-Process -Id $entry.id -ErrorAction SilentlyContinue};throw}
