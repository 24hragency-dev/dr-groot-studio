param([ValidateSet('Extract','Inspect','WebViewCheck','WebViewInstall')][string]$Action='Inspect',[string]$Archive,[string]$Destination)
$ErrorActionPreference='Stop'
function HasWebView {
 foreach($key in @('HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}','HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}','HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}')){
  $version=(Get-ItemProperty -LiteralPath $key -Name pv -ErrorAction SilentlyContinue).pv
  if($version -and $version -ne '0.0.0.0'){return $true}
 }
 return $false
}
if($Action -eq 'WebViewCheck'){[pscustomobject]@{installed=(HasWebView)}|ConvertTo-Json -Compress;exit}
if($Action -eq 'WebViewInstall'){
 if(HasWebView){exit}
 $cache=Join-Path $PSScriptRoot 'downloads';New-Item -ItemType Directory -Path $cache -Force|Out-Null
 $bootstrap=Join-Path $cache 'MicrosoftEdgeWebview2Setup.exe'
 Invoke-WebRequest -UseBasicParsing -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $bootstrap
 $signature=Get-AuthenticodeSignature -LiteralPath $bootstrap
 if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation'){throw 'Microsoft signature verification failed. WebView2 was not executed.'}
 $process=Start-Process -FilePath $bootstrap -ArgumentList '/silent','/install' -WindowStyle Hidden -PassThru -Wait
 if($process.ExitCode -notin @(0,3010) -or !(HasWebView)){throw 'WebView2 setup did not finish. Open the Microsoft installer once and rerun setup.'}
 exit
}
if($Action -eq 'Inspect'){
 $os=Get-CimInstance Win32_OperatingSystem
 $drive=Get-Item -LiteralPath $PSScriptRoot
 [pscustomobject]@{windows=$os.Caption;build=$os.BuildNumber;architecture=$env:PROCESSOR_ARCHITECTURE;ramGiB=[math]::Round($os.TotalVisibleMemorySize/1MB,1);freeGiB=[math]::Round($drive.PSDrive.Free/1GB,1)}|ConvertTo-Json -Compress
 exit
}
$allowed=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'runtimes'))+[IO.Path]::DirectorySeparatorChar
$resolved=[IO.Path]::GetFullPath($Destination)
if(!$resolved.StartsWith($allowed,[StringComparison]::OrdinalIgnoreCase)){throw 'Installer extraction must stay inside this copy''s runtimes folder.'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($Archive)
try{
 foreach($entry in $zip.Entries){
  if($entry.FullName -match '(^[\\/]|:)' -or $entry.FullName.Contains('..\') -or $entry.FullName.Contains('../')){throw 'Unsafe archive path.'}
  $target=[IO.Path]::GetFullPath((Join-Path $resolved $entry.FullName))
  if(!$target.StartsWith($resolved+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) -and $target -ne $resolved){throw 'Archive entry escapes its installation folder.'}
 }
}finally{$zip.Dispose()}
New-Item -ItemType Directory -Path $resolved -Force|Out-Null
Expand-Archive -LiteralPath $Archive -DestinationPath $resolved -Force
