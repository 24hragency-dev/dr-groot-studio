param([string]$StageFolder,[switch]$Confirmed,[switch]$Restart,[switch]$Rollback)
$ErrorActionPreference='Stop'
try{
$root=[IO.Path]::GetFullPath($PSScriptRoot)
$config=Get-Content -LiteralPath (Join-Path $root 'studio.config.json') -Raw|ConvertFrom-Json
try{
 $state=Invoke-RestMethod 'http://127.0.0.1:8788/api/state' -TimeoutSec 3
 if($state.activeJob.status -eq 'running' -or @($state.controls|Where-Object {$_.status -in @('queued','processing')}).Count){throw 'Finish the active video/edit before updating.'}
}catch{if($_.Exception.Message -like '*Finish the active*'){throw}}
foreach($name in @('buffer-publish-queue.json','publishing-records.json','telegram-deliveries.json')){
 $f=Join-Path $root "local_video_pipeline\$name"
 if((Test-Path -LiteralPath $f) -and @((Get-Content -LiteralPath $f -Raw|ConvertFrom-Json)|Where-Object {$_.status -in @('publishing','uploading','sending') -or @($_.targets|Where-Object {$_.status -in @('submitting','retrying_existing')}).Count}).Count){throw 'Wait for active uploads or publication to finish.'}
}
if(!$Rollback){if(!$StageFolder){$StageFolder=Read-Host 'Paste the verified stage folder shown by Check for Updates'};$stage=(Resolve-Path -LiteralPath $StageFolder).Path;$allowed=(Join-Path $root 'work\updates')+'\';if(!$stage.StartsWith($allowed,[StringComparison]::OrdinalIgnoreCase)){throw 'Select a stage inside this app work\updates folder.'}}
if(!$Confirmed -and (Read-Host 'Type UPDATE to stop the app and replace code, preserving accounts and videos') -cne 'UPDATE'){exit}
Start-Sleep -Seconds 2
& (Join-Path $root 'Stop Studio.ps1')
if($Rollback -and (Test-Path -LiteralPath (Join-Path $root 'Enable Auto Start.ps1'))){& (Join-Path $root 'Enable Auto Start.ps1') -Disable}
if($Rollback){& $config.node (Join-Path $root 'apply-code-update.mjs') --rollback}else{& $config.node (Join-Path $root 'apply-code-update.mjs') $stage}
if($LASTEXITCODE -ne 0){throw 'Update failed. Previous code was restored when copying had begun. Read the error above and start the app again.'}
if(!$Rollback -and (Test-Path -LiteralPath (Join-Path $root 'Enable Auto Start.ps1'))){
 $preferences=Join-Path $root 'work\startup-preferences.json'
 $enable=!(Test-Path -LiteralPath $preferences) -or (Get-Content -LiteralPath $preferences -Raw|ConvertFrom-Json).enabled -eq $true
 if($enable){try{& (Join-Path $root 'Enable Auto Start.ps1')}catch{Write-Warning ('Startup registration failed: '+$_.Exception.Message+'. Run Enable Auto Start.cmd to repair.')}}
}
if($Restart){try{& (Join-Path $root 'Start Studio.ps1') -Background}catch{if(!$Rollback){& $config.node (Join-Path $root 'apply-code-update.mjs') --rollback};throw 'Startup failed after update. Previous code was restored. Run Start Studio.cmd and inspect the logs.'}}
Write-Host 'Finished. Settings, accounts and videos were preserved.'

}catch{
 $failure=$_.Exception.Message
 $reportDir=Join-Path $PSScriptRoot 'outputs'
 New-Item -ItemType Directory -Path $reportDir -Force|Out-Null
 @{ok=$false;error=$failure;at=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $reportDir 'update-result.json') -Encoding UTF8
 Write-Error $failure
 exit 1
}
