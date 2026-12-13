# 跨領域個人學術星雲與多代理研究工作台 (Academic Nebula)

一套可本機自架的個人論文閱讀與跨領域探索工作台：支援多尺度降維陪讀（宏觀直覺、歷史脈絡對照、微觀推導）、動態知識星圖、跨學科結構同構推薦，以及個人閱讀品味演化。

---

## 快速開始：Windows 綠色免安裝版（推薦一般使用者）

**無需安裝 Python、Node.js、Docker 或資料庫**，下載解壓縮即可把自己的電腦當成私人工作台伺服器使用：

1. **下載發行版**
   前往本專案的 [**GitHub Releases**](https://github.com/Zarukodo/Learning/releases) 頁面，下載最新版本的 `AcademicNebula-win64.zip`。
2. **解壓縮並啟動**
   將壓縮檔完整解壓縮至任意資料夾，進入資料夾後雙擊 **`AcademicNebula.exe`**（或 `一鍵啟動_AcademicNebula.bat`）。
   > **若 Windows 跳出「已保護您的電腦」藍色警示視窗**：因為本開源工具尚未購買商業數位簽章，屬於正常現象，點擊「**其他資訊**」→「**仍要執行**」即可啟動。
3. **開始使用**
   * 啟動後會開啟一個黑色服務終端機視窗，並**自動打開預設瀏覽器**進入工作台（預設位址 `http://127.0.0.1:8000`，若該埠被佔用會自動順延）。
   * **使用期間請勿關閉黑色終端機視窗**；使用完畢後直接關閉該視窗即可停止伺服器。
4. **設定 AI 模型金鑰**
   * 首次開啟請先註冊一個本機帳號（帳密僅存於你自己的電腦，不需外連任何帳號系統）。
   * 登入後前往「**設定 → 模型設定**」，填入你自己的 **Gemini / OpenAI / Anthropic API Key**，或連接電腦本機執行的 **Ollama**（預設 `http://localhost:11434`，完全離線免費）。

### 資料保存與版本升級
* 首次啟動會於同目錄自動產生 `data/`（內含 `academic_nebula.db` 與上傳的 PDF 檔案）以及 `.env`（含自動生成的本機隨機安全金鑰）。
* **所有文獻、筆記與金鑰皆保存在你自己的電腦中**，不會上傳至任何第三方平台（僅在進行 AI 解析時呼叫你所設定的模型供應商）。
* 日後更新至新版本時，將原本的 **`data/`** 與 **`.env`** 保留或複製到新版本資料夾，即可延續全部資料。

> **系統需求備註**：綠色免安裝包目前提供 **Windows 10 / 11 (64 位元)**；macOS 與 Linux 使用者請參閱下方「本地開發 / 容器啟動方式」。

---

## 架構與規格文件

本專案目前已完成 **Phase 1（Onboarding、降維陪讀閉環）與 Phase 2（跨領域結構同構推薦、品味演化）**，完整規劃請參閱 `docs/` 目錄：
- [總理開發規格書](docs/00_MASTER_SPEC.md)
- [Phase 1 規格書](docs/PHASE_1_SPEC.md)
- [Phase 2 規格書](docs/PHASE_2_SPEC.md)
- [Phase 3 規格書](docs/PHASE_3_SPEC.md)
- [Phase 4 規格書](docs/PHASE_4_SPEC.md)

---

## 開發者指南：本地開發與自行建置

### 1. 從原始碼啟動（Windows / macOS / Linux）

**啟動後端 FastAPI (`apps/api`)：**
```powershell
cd apps/api
python -m venv .venv
# Windows 啟動虛擬環境（macOS/Linux 請改用 source .venv/bin/activate）
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
# 選填：複製 .env.example 為 .env 並調整設定
uvicorn app.main:app --reload --port 8000
```

**啟動前端 Web App (`apps/web`)：**
```powershell
cd apps/web
npm install
npm run dev
```
開啟瀏覽器前往 `http://localhost:5173`。

### 2. 使用 Docker Compose（進階多服務部署）
若想以 PostgreSQL (`pgvector`) + Redis + ARQ Worker 運行，可使用根目錄的 [docker-compose.yml](docker-compose.yml)。

### 3. 自行打包 Windows 綠色發行版
```powershell
.\scripts\build_portable.ps1
```
建置完成後會產出於 `release/AcademicNebula-win64/` 與 `release/AcademicNebula-win64.zip`。
