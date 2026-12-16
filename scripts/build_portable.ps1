$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$WebDir = Join-Path $RepoRoot "apps\web"
$ApiDir = Join-Path $RepoRoot "apps\api"
$VenvPython = Join-Path $ApiDir ".venv\Scripts\python.exe"
$ReleaseRoot = Join-Path $RepoRoot "release"
$TargetDir = Join-Path $ReleaseRoot "LearningLibrary-win64"
$ZipPath = Join-Path $ReleaseRoot "LearningLibrary-win64.zip"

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
    & $VenvPython -m PyInstaller --clean --noconfirm (Join-Path $ApiDir "LearningLibrary.spec")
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

Copy-Item -Recurse -Force (Join-Path $ApiDir "dist\LearningLibrary") $TargetDir

$UsageText = @"
LearningLibrary — 發散思維的個人書庫 (Windows x64)
=========================================

【如何啟動】
1. 直接雙擊「LearningLibrary.exe」即可像一般電腦軟體一樣開啟獨立視窗（也可對它按右鍵 -> 傳送到 -> 桌面當作捷徑）。
2. 使用完畢直接關閉視窗，背景本機伺服器就會自動跟著關閉。

【資料保存與安全】
- 首次啟動會在同目錄自動建立「.env」（含自動產生的隨機 SECRET_KEY）與「data\」資料夾。
- 您的資料庫（data\academic_nebula.db）、上傳檔案（data\storage\）與瀏覽器登入狀態皆只存在您自己的電腦中。
- 未來更新版本時，只要保留原本的「data\」與「.env」即可延續全部資料。

【AI 模型設定】
- 開啟軟體並註冊/登入本機帳號後，可於「AI 設定」填入您自己的 Gemini / OpenAI / Anthropic API Key，
  或連接您電腦上本機執行的 Ollama（預設 http://localhost:11434）。

【外部 AI 助手 (MCP) 串接】
- 前往「AI 設定 -> 外部代理協作 (MCP)」建立本機 Token，即可讓 Antigravity / Cursor / Claude Desktop
  透過「LearningLibrary.exe --mcp」免開視窗直接讀寫您的個人書庫與知識星圖。
"@
Set-Content -Path (Join-Path $TargetDir "使用說明_README.txt") -Value $UsageText -Encoding UTF8

Compress-Archive -Path $TargetDir -DestinationPath $ZipPath -CompressionLevel Optimal

Write-Host ""
Write-Host "Build completed!" -ForegroundColor Green
Write-Host "Portable folder : $TargetDir"
Write-Host "Portable zip    : $ZipPath"
