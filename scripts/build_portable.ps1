$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$WebDir = Join-Path $RepoRoot "apps\web"
$ApiDir = Join-Path $RepoRoot "apps\api"
$VenvPython = Join-Path $ApiDir ".venv\Scripts\python.exe"
$ReleaseRoot = Join-Path $RepoRoot "release"
$TargetDir = Join-Path $ReleaseRoot "AcademicNebula-win64"
$ZipPath = Join-Path $ReleaseRoot "AcademicNebula-win64.zip"

Write-Host "[1/4] Building frontend (apps/web)..." -ForegroundColor Cyan
Push-Location $WebDir
try {
    if (-not (Test-Path (Join-Path $WebDir "node_modules"))) {
        npm install
        if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
    }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
}
finally {
    Pop-Location
}

Write-Host "[2/4] Checking PyInstaller in backend venv..." -ForegroundColor Cyan
if (-not (Test-Path $VenvPython)) {
    throw "Python venv not found at $VenvPython"
}
& $VenvPython -m PyInstaller --version | Out-Null
if ($LASTEXITCODE -ne 0) {
    & $VenvPython -m pip install pyinstaller
    if ($LASTEXITCODE -ne 0) { throw "Failed to install pyinstaller" }
}

Write-Host "[3/4] Packaging standalone Windows bundle with PyInstaller..." -ForegroundColor Cyan
Push-Location $ApiDir
try {
    & $VenvPython -m PyInstaller --clean --noconfirm (Join-Path $ApiDir "AcademicNebula.spec")
    if ($LASTEXITCODE -ne 0) { throw "PyInstaller build failed" }
}
finally {
    Pop-Location
}

Write-Host "[4/4] Assembling portable release folder and zip..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $ReleaseRoot | Out-Null
if (Test-Path $TargetDir) {
    Remove-Item -Recurse -Force $TargetDir
}
if (Test-Path $ZipPath) {
    Remove-Item -Force $ZipPath
}

Copy-Item -Recurse -Force (Join-Path $ApiDir "dist\AcademicNebula") $TargetDir

$UsageText = @"
Academic Nebula 綠色免安裝版 (Windows x64)
=========================================

【如何啟動】
1. 直接雙擊「AcademicNebula.exe」即可啟動本機伺服器並自動開啟瀏覽器。
   （若預設 8000 埠已被佔用，程式會自動改用下一個可用埠號。）
2. 啟動後的黑色終端機視窗請保持開啟；關閉該視窗即代表停止伺服器。

【資料保存與安全】
- 首次啟動會在同目錄自動建立「.env」（含自動產生的隨機 SECRET_KEY）與「data\」資料夾。
- 您的資料庫（data\academic_nebula.db）與上傳的論文 PDF（data\storage\）皆只存在您自己的電腦中。
- 未來更新版本時，只要保留原本的「data\」與「.env」即可延續全部資料。

【AI 模型設定】
- 開啟網頁並註冊/登入本機帳號後，可於「設定 -> 模型設定」填入您自己的 Gemini / OpenAI / Anthropic API Key，
  或連接您電腦上本機執行的 Ollama（預設 http://localhost:11434）。
"@
Set-Content -Path (Join-Path $TargetDir "使用說明_README.txt") -Value $UsageText -Encoding UTF8

$BatContent = @"
@echo off
chcp 65001 >nul
cd /d "%~dp0"
start "" "%~dp0AcademicNebula.exe"
"@
Set-Content -Path (Join-Path $TargetDir "一鍵啟動_AcademicNebula.bat") -Value $BatContent -Encoding ASCII

Compress-Archive -Path (Join-Path $TargetDir "*") -DestinationPath $ZipPath -CompressionLevel Optimal

Write-Host ""
Write-Host "Build completed!" -ForegroundColor Green
Write-Host "Portable folder : $TargetDir"
Write-Host "Portable zip    : $ZipPath"
