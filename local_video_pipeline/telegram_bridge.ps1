param(
  [Parameter(Mandatory=$true)][string]$RequestPath,
  [Parameter(Mandatory=$true)][string]$ResponsePath
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http
$envFile = Join-Path (Split-Path -Parent $PSScriptRoot) 'config\telegram.env'
$tokenLine = Get-Content -LiteralPath $envFile | Where-Object { $_ -match '^TELEGRAM_BOT_TOKEN=' } | Select-Object -First 1
if (!$tokenLine) { throw 'TELEGRAM_BOT_TOKEN is missing' }
$token = $tokenLine.Substring($tokenLine.IndexOf('=') + 1).Trim().Trim('"').Trim("'")
$req = Get-Content -Raw -Encoding UTF8 -LiteralPath $RequestPath | ConvertFrom-Json
$base = "https://api.telegram.org/bot$token"
$http = [System.Net.Http.HttpClient]::new()
$http.Timeout = [TimeSpan]::FromSeconds(45)
if ($req.operation -eq 'sendDocument' -or $req.operation -eq 'downloadFile') { $http.Timeout = [TimeSpan]::FromMinutes(5) }
try {
  if ($req.operation -eq 'downloadFile') {
    $fileFields = [System.Collections.Generic.Dictionary[string,string]]::new()
    $fileFields['file_id'] = [string]$req.fileId
    $infoResp = $http.PostAsync("$base/getFile", [System.Net.Http.FormUrlEncodedContent]::new($fileFields)).GetAwaiter().GetResult()
    $info = ($infoResp.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json)
    if (!$info.ok) { throw $info.description }
    $bytes = $http.GetByteArrayAsync("https://api.telegram.org/file/bot$token/$($info.result.file_path)").GetAwaiter().GetResult()
    [System.IO.File]::WriteAllBytes($req.destination, $bytes)
    [System.IO.File]::WriteAllText($ResponsePath, (@{ ok = $true } | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
  } else {
    if ($req.operation -eq 'sendDocument') {
      $multi = [System.Net.Http.MultipartFormDataContent]::new()
      foreach ($p in $req.body.PSObject.Properties) { $multi.Add([System.Net.Http.StringContent]::new([string]$p.Value), $p.Name) }
      $stream = [System.IO.File]::OpenRead($req.file)
      $fileContent = [System.Net.Http.StreamContent]::new($stream)
      $multi.Add($fileContent, 'document', [System.IO.Path]::GetFileName($req.file))
      $resp = $http.PostAsync("$base/sendDocument", $multi).GetAwaiter().GetResult()
      $stream.Dispose(); $multi.Dispose()
    } else {
      $payload = [System.Collections.Generic.Dictionary[string,string]]::new()
      foreach ($p in $req.body.PSObject.Properties) { $payload[$p.Name] = [string]$p.Value }
      $content = [System.Net.Http.FormUrlEncodedContent]::new($payload)
      $resp = $http.PostAsync("$base/$($req.operation)", $content).GetAwaiter().GetResult()
    }
    $text = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    [System.IO.File]::WriteAllText($ResponsePath, $text, (New-Object System.Text.UTF8Encoding($false)))
  }
} finally { $http.Dispose() }
