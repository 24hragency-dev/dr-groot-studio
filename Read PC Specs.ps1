param([switch]$Json)
$ErrorActionPreference='Stop'
$os=Get-CimInstance Win32_OperatingSystem
$cpu=Get-CimInstance Win32_Processor|Select-Object -First 1
$gpus=@(Get-CimInstance Win32_VideoController|ForEach-Object {$_.Name})
$vram=0
$smi=Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
if($smi){try{$values=& $smi.Source --query-gpu=memory.total --format=csv,noheader,nounits 2>$null;foreach($value in $values){$n=0.0;if([double]::TryParse($value.Trim(),[ref]$n)){$vram=[Math]::Max($vram,$n/1024)}}}catch{}}
$disk=Get-Item -LiteralPath $PSScriptRoot
$arch=if($env:PROCESSOR_ARCHITEW6432){$env:PROCESSOR_ARCHITEW6432}else{$env:PROCESSOR_ARCHITECTURE}
$spec=[ordered]@{checkedAt=[DateTime]::UtcNow.ToString('o');windows=$os.Caption;build=[int]$os.BuildNumber;architecture=$(if($arch -eq 'AMD64'){'x64'}else{$arch});cpu=$cpu.Name;cores=$cpu.NumberOfLogicalProcessors;ramGiB=[Math]::Round($os.TotalVisibleMemorySize/1MB,1);freeGiB=[Math]::Round($disk.PSDrive.Free/1GB,1);graphics=$gpus;nvidiaVramGiB=[Math]::Round($vram,1)}
$out=Join-Path $PSScriptRoot 'outputs';New-Item -ItemType Directory -Path $out -Force|Out-Null
$spec|ConvertTo-Json -Depth 3|Set-Content -LiteralPath (Join-Path $out 'pc-specs.json') -Encoding UTF8
if($Json){$spec|ConvertTo-Json -Depth 3 -Compress;exit}
Write-Host "Windows: $($spec.windows) (build $($spec.build), $($spec.architecture))"
Write-Host "CPU: $($spec.cpu) | RAM: $($spec.ramGiB) GB | Free space: $($spec.freeGiB) GB"
Write-Host "Graphics: $($gpus -join ', ') | NVIDIA VRAM: $($spec.nvidiaVramGiB) GB"
Write-Host 'Specs stay on this PC. Setup does not upload this report.'
if($spec.architecture -ne 'x64' -or $spec.build -lt 19045 -or $spec.ramGiB -lt 15){throw 'This PC does not meet the local setup requirements: x64 Windows 10 22H2+ and at least 16 GB RAM.'}
if($spec.ramGiB -lt 31 -or $vram -lt 8){Write-Host 'Conservative mode recommended. CPU processing can be slow.' -ForegroundColor Yellow}
