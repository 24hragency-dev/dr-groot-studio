param([Parameter(Mandatory=$true)][string]$File,[string]$Report)
$ErrorActionPreference='Stop'
$target=(Resolve-Path -LiteralPath $File).Path
if(!$Report){$Report=Join-Path (Split-Path $target) 'DR-Groot-Studio-Signing.json'}
$certificate=$null;$temporary=$null;$importedNew=$false
try {
 if($env:STUDIO_CODESIGN_PFX_BASE64){
  $temporary=Join-Path $env:TEMP ('studio-codesign-'+[Guid]::NewGuid().ToString('N')+'.pfx')
  [IO.File]::WriteAllBytes($temporary,[Convert]::FromBase64String($env:STUDIO_CODESIGN_PFX_BASE64))
  $password=ConvertTo-SecureString ([string]$env:STUDIO_CODESIGN_PASSWORD) -AsPlainText -Force
  $existingThumbprints=@(Get-ChildItem Cert:\CurrentUser\My|ForEach-Object {$_.Thumbprint})
  $certificate=Import-PfxCertificate -FilePath $temporary -Password $password -CertStoreLocation Cert:\CurrentUser\My
  $importedNew=$certificate.Thumbprint -notin $existingThumbprints
  if(!$certificate.HasPrivateKey -or !@($certificate.EnhancedKeyUsageList|Where-Object {$_.ObjectId -eq '1.3.6.1.5.5.7.3.3'}).Count){throw 'A valid code-signing certificate with its private key is required.'}
  if($certificate.NotAfter -lt (Get-Date)){throw 'The code-signing certificate has expired.'}
  $chain=[Security.Cryptography.X509Certificates.X509Chain]::new()
  if(!$chain.Build($certificate)){throw 'The signing certificate must chain to an existing trusted authority. No trust-store changes were made.'}
  $signtool=Get-ChildItem -LiteralPath (Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin') -Filter signtool.exe -Recurse | Where-Object {$_.FullName -match '\\x64\\signtool.exe$'} | Sort-Object FullName -Descending | Select-Object -First 1
  if(!$signtool){throw 'Install the official Windows SDK signing tools before enabling publisher signing.'}
  & $signtool.FullName sign /sha1 $certificate.Thumbprint /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $target
  if($LASTEXITCODE -ne 0){throw 'SignTool did not complete successfully.'}
  & $signtool.FullName verify /pa /all /v $target
  if($LASTEXITCODE -ne 0){throw 'The installer signature did not verify.'}
 }
 $signature=Get-AuthenticodeSignature -LiteralPath $target
 if($certificate -and $signature.Status -ne 'Valid'){throw 'Windows did not validate the final installer signature.'}
 $result=[ordered]@{schema=1;authenticodeStatus=[string]$signature.Status;publisherSigned=($signature.Status -eq 'Valid');note=$(if($signature.Status -eq 'Valid'){'Windows publisher signature verified.'}else{'No trusted publisher certificate is configured. GitHub build provenance is separate from Windows publisher signing.'})}
 [IO.File]::WriteAllText([IO.Path]::GetFullPath($Report),($result|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
 Write-Output ('Installer publisher signature: '+$signature.Status)
} finally {
 if($temporary -and (Test-Path -LiteralPath $temporary)){Remove-Item -LiteralPath $temporary -Force}
 if($certificate -and $importedNew){Remove-Item -LiteralPath ('Cert:\CurrentUser\My\'+$certificate.Thumbprint) -ErrorAction SilentlyContinue}
}
