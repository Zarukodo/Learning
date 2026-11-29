# 跨領域個人學術星雲與多代理研究工作台 (Academic Nebula)

本專案目前已完成 **Phase 1：Onboarding、降維陪讀閉環與 Web App 基礎**。
完整架構與四階段規格書請參閱 `docs/` 目錄：
- [總理開發規格書](docs/00_MASTER_SPEC.md)
- [Phase 1 規格書](docs/PHASE_1_SPEC.md)
- [Phase 2 規格書](docs/PHASE_2_SPEC.md)
- [Phase 3 規格書](docs/PHASE_3_SPEC.md)
- [Phase 4 規格書](docs/PHASE_4_SPEC.md)

## 本地開發啟動方式

### 1. 啟動後端 FastAPI (`apps/api`)
```powershell
cd D:\Learning\apps\api
# 如尚未建立環境可執行 pip install -r requirements.txt
# 選填：複製 .env.example 為 .env 並填入 GEMINI_API_KEY（也可登入後直接在網頁設定）
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

### 2. 啟動前端 Web App (`apps/web`)
```powershell
cd D:\Learning\apps\web
npm run dev
```
開啟瀏覽器前往 `http://localhost:5173`。
