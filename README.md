# 跨領域個人學術星雲與多代理研究工作台 (Academic Nebula)

本專案目前已完成 **Phase 1：Onboarding、降維陪讀閉環與 Web App 基礎**。
完整架構與四階段規格書請參閱 `docs/` 目錄：
- [總理開發規格書](docs/00_MASTER_SPEC.md)
- [Phase 1 規格書](docs/PHASE_1_SPEC.md)
- [Phase 2 規格書](docs/PHASE_2_SPEC.md)
- [Phase 3 規格書](docs/PHASE_3_SPEC.md)
- [Phase 4 規格書](docs/PHASE_4_SPEC.md)

## 綠色免安裝版（Windows 一鍵啟動）

1. 前往專案建置產出的 `release/AcademicNebula-win64.zip`（或 GitHub Releases）下載並解壓縮。
2. 雙擊 `AcademicNebula.exe`，程式會自動初始化本機資料庫與安全金鑰，並自動開啟瀏覽器進入工作台。
3. 您的論文 PDF、個人筆記與資料庫皆保存於同目錄下的 `data/` 資料夾中（完全留在本機，不會上傳至任何第三方伺服器）。

> 若想從原始碼自行打包綠色發行版，可執行：
> ```powershell
> .\scripts\build_portable.ps1
> ```

## 本地開發啟動方式

### 1. 啟動後端 FastAPI (`apps/api`)
```powershell
cd apps/api
# 如尚未建立環境可執行 pip install -r requirements.txt
# 選填：複製 .env.example 為 .env 並填入 GEMINI_API_KEY（也可登入後直接在網頁設定）
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

### 2. 啟動前端 Web App (`apps/web`)
```powershell
cd apps/web
npm install
npm run dev
```
開啟瀏覽器前往 `http://localhost:5173`。
