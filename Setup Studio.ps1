param([switch]$CheckOnly,[switch]$Install)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
Write-Host 'DR Groot Studio - setup and repair' -ForegroundColor Cyan
& (Join-Path $PSScriptRoot 'Read PC Specs.ps1') -Json:$CheckOnly
Write-Host 'This setup installs missing free tools and local models for this copy. Your own accounts stay separate.'
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'setup-sources.json') -Raw|ConvertFrom-Json
$nodeCommand=Get-Command node.exe -ErrorAction SilentlyContinue
$node=if($nodeCommand){$nodeCommand.Source}else{$null}
if($node){try{if([int]((& $node -p 'process.versions.node.split(String.fromCharCode(46))[0]')|Select-Object -Last 1) -lt 22){$node=$null}}catch{$node=$null}}
$privateNode=Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'runtimes') -Filter node.exe -Recurse -ErrorAction SilentlyContinue|Select-Object -First 1
if(!$node -and $privateNode){$node=$privateNode.FullName}
if($CheckOnly){
 & (Join-Path $PSScriptRoot 'installer_helpers.ps1') -Action Inspect
 if($node){& $node (Join-Path $PSScriptRoot 'setup-wizard.mjs') --check}else{Write-Host 'MISSING: Node.js 22+. Run Setup Studio.cmd to install the verified portable runtime.'}
 exit
}
if([int](Get-CimInstance Win32_OperatingSystem).BuildNumber -lt 19045){throw 'Windows 10 22H2 or Windows 11 is required for the downloaded local runtimes.'}
if($env:PROCESSOR_ARCHITECTURE -ne 'AMD64'){throw 'This package requires 64-bit Intel/AMD Windows. ARM PCs need a separate compatible engine package.'}
Write-Host 'First installation can download 20-40+ GB of models. Allow at least 60 GB free. No card or paid plan is required.'
Write-Host 'Downloads use the official projects listed in setup-sources.json. Their licenses apply. GPU drivers and account sign-ins may need you.'
$answer=Read-Host 'Review the PC report above. Press Enter to install missing components (20-40+ GB), or type CHECK to inspect only'
if($answer -match '^check$'){& (Join-Path $PSScriptRoot 'Setup Studio.ps1') -CheckOnly;exit}
if($answer.Trim()){Write-Host 'Setup cancelled without installing.';exit}
if(!$node){
 $cache=Join-Path $PSScriptRoot 'downloads';New-Item -ItemType Directory -Path $cache -Force|Out-Null
 $archive=Join-Path $cache 'node.zip';$source=$manifest.assets.node
 if(!(Test-Path -LiteralPath $archive) -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $source.sha256){
  Write-Host 'Downloading Node.js from nodejs.org...'
  [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -UseBasicParsing -Uri $source.url -OutFile ($archive+'.part')
  if((Get-FileHash -LiteralPath ($archive+'.part') -Algorithm SHA256).Hash -ne $source.sha256){throw 'Node.js checksum failed. The download was not executed.'}
  Move-Item -LiteralPath ($archive+'.part') -Destination $archive -Force
 }
 $dest=Join-Path $PSScriptRoot ('runtimes\node-'+$source.version)
 & (Join-Path $PSScriptRoot 'installer_helpers.ps1') -Action Extract -Archive $archive -Destination $dest
 $node=(Get-ChildItem -LiteralPath $dest -Filter node.exe -Recurse|Select-Object -First 1).FullName
}
& $node (Join-Path $PSScriptRoot 'setup-wizard.mjs') --install
if($LASTEXITCODE -ne 0){throw 'Setup stopped. See outputs\setup-report.html for the exact missing item. Rerun setup to resume.'}
New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot 'config') -Force|Out-Null
$envFile=Join-Path $PSScriptRoot 'config\telegram.env'
if(!(Test-Path -LiteralPath $envFile)){
 Write-Host 'Create your own bot in Telegram @BotFather, then enter its token. Leave blank to finish account setup later.'
 $secure=Read-Host 'Your Telegram bot token (hidden)' -AsSecureString
 $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
 try{$token=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)}
 if($token){
  if($token -notmatch '^\d+:[A-Za-z0-9_-]{20,}$'){throw 'Invalid bot token format. Software is installed; rerun setup to enter your token.'}
  $userId=(Read-Host 'Your numeric Telegram user ID').Trim()
  if($userId -notmatch '^\d{4,25}$'){throw 'Enter your own numeric Telegram ID. Software is installed; rerun setup to continue.'}
  [IO.File]::WriteAllText($envFile,"TELEGRAM_BOT_TOKEN=$token`nTELEGRAM_ALLOWED_USERS=$userId`n",[Text.UTF8Encoding]::new($false))
  $token=$null
 }
}
try{& (Join-Path $PSScriptRoot 'Enable Auto Start.ps1')}catch{Write-Warning ('Automatic startup could not be registered: '+$_.Exception.Message+'. Run Enable Auto Start.cmd after setup.')}
Write-Host 'Software setup finished. Read HOW TO USE.html. Share only the clean ZIP, never your configured folder.' -ForegroundColor Green
if(Test-Path -LiteralPath $envFile){$start=Read-Host 'Press Enter to start Studio now, or type LATER';if(!$start.Trim()){& (Join-Path $PSScriptRoot 'Start Studio.ps1')}}else{Write-Host 'Still needed: your Telegram bot. Rerun Setup Studio.cmd to connect it before starting the full worker.'}
