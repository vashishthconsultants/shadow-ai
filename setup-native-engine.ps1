# Shadow v4.0 — Optional 1-Click Native Offline C++ Engine Setup (whisper.cpp + ggml-small-q5_1.bin)
$ErrorActionPreference = "Stop"
$nativeDir = Join-Path $env:LOCALAPPDATA "ShadowNative"
New-Item -ItemType Directory -Force -Path $nativeDir | Out-Null

$exePath = Get-ChildItem -Path $nativeDir -Recurse -Include "whisper-cli.exe","main.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $exePath) {
  Write-Host "[1/2] Downloading native whisper.cpp Windows x64..." -ForegroundColor Cyan
  $downloadUrl = $null
  try {
    $releases = Invoke-RestMethod -Uri "https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=10" -Headers @{ "User-Agent" = "ShadowApp" }
    foreach ($rel in $releases) {
      $asset = $rel.assets | Where-Object { $_.name -match "whisper-bin-x64\.zip$" } | Select-Object -First 1
      if (-not $asset) {
        $asset = $rel.assets | Where-Object { $_.name -match "(bin|win).*x64.*\.zip$" -and $_.name -notmatch "cublas|cuda|hip|vulkan" } | Select-Object -First 1
      }
      if ($asset) { $downloadUrl = $asset.browser_download_url; break }
    }
  } catch {}
  if (-not $downloadUrl) { $downloadUrl = "https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.3/whisper-bin-x64.zip" }
  $zipPath = Join-Path $nativeDir "whisper-bin.zip"
  Invoke-WebRequest -Uri $downloadUrl -OutFile $zipPath
  Expand-Archive -Path $zipPath -DestinationPath $nativeDir -Force
  Remove-Item $zipPath -Force
}

$modelPath = Join-Path $nativeDir "ggml-small-q5_1.bin"
if (!(Test-Path $modelPath)) {
  Write-Host "[2/2] Downloading ggml-small-q5_1.bin (~190 MB, one-time)..." -ForegroundColor Cyan
  Invoke-WebRequest -Uri "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin" -OutFile $modelPath
}

Write-Host "Native Offline C++ Engine Ready in $nativeDir!" -ForegroundColor Green
