$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$VenvPython = Join-Path $RepoRoot "apps\api\.venv\Scripts\python.exe"
$MigratePy = Join-Path $PSScriptRoot "migrate_dev_data.py"

if (-not (Test-Path $VenvPython)) {
    throw "Python venv not found at $VenvPython. Please set up apps/api/.venv first."
}

& $VenvPython $MigratePy @args
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
