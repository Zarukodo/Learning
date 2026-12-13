# 發散思維的個人書庫

這是一個可以架在自己電腦上的論文與資料閱讀工具。你可以把 PDF、Word、EPUB 或網路文章／YouTube 連結匯入進來，用自己設定的 AI 模型（Gemini、OpenAI、Anthropic 或本機 Ollama）幫你用白話整理重點、對照過去讀過的資料、推薦跨領域相關文章，並記錄個人筆記。

所有檔案與資料都只存在你自己的電腦裡。

---

## 安裝與使用

### 方式一：Windows 綠色免安裝版（推薦一般使用者）

支援 **Windows 10 / 11（64 位元）**，**不需要安裝 Python、Node.js 或資料庫**：

1. **下載與解壓縮**
   到右側的 [Releases](https://github.com/Zarukodo/Learning/releases) 頁面下載最新的 `DivergentLibrary-win64.zip`，解壓縮到任意資料夾。
2. **啟動程式**
   進入資料夾，雙擊 `DivergentLibrary.exe`。
   * 如果 Windows 跳出「已保護您的電腦」藍色畫面，點「**其他資訊**」→「**仍要執行**」即可（因為沒有買付費軟體簽章，這是正常現象）。
3. **開始使用**
   * 啟動後會出現一個黑色視窗，同時會自動打開瀏覽器（預設網址 `http://127.0.0.1:8000`）。
   * **使用期間請勿關閉黑色視窗**，要關閉程式時直接關掉這個視窗即可。
   * 第一次開啟請先註冊一個本機帳號，登入後到「**AI 設定**」填入你自己的 API Key（或填本機 Ollama 位址），就能開始上傳文件與使用 AI 功能。
4. **資料保存與更新**
   * 上傳的檔案、資料庫與設定都會存在同一個資料夾底下的 `data/` 和 `.env`。
   * 以後如果要更新版本，把舊資料夾的 `data/` 和 `.env` 複製到新版本資料夾覆蓋即可，原本的資料不會不見。

### 方式二：Docker（Mac / Linux / Windows / NAS 通用）

如果電腦已經裝好 **Docker Desktop**（支援 Intel/AMD 與 Apple M 系列晶片），只要一行指令就能啟動：

```bash
docker run -d --name divergent-library -p 8000:8000 -v ./data:/app/data ghcr.io/zarukodo/divergent-library:latest
```

啟動後打開瀏覽器前往 `http://127.0.0.1:8000` 即可使用，資料會保存在你目前目錄的 `data/` 資料夾。

---

## 想要自行修改或開發

### 1. 本機開發環境啟動

需要預先安裝 **Python 3.11+** 與 **Node.js 18+**。

**啟動後端 (`apps/api`)：**
```powershell
cd apps/api
python -m venv .venv
.\.venv\Scripts\Activate.ps1    # macOS / Linux 請改用: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

**啟動前端 (`apps/web`)：**
```powershell
cd apps/web
npm install
npm run dev
```

啟動後打開瀏覽器前往 `http://localhost:5173` 即可。

### 2. 重新打包 Windows 免安裝版
改完程式碼後如果想自己重新產出壓縮檔，執行：
```powershell
.\scripts\build_portable.ps1
```
打包好的檔案會放在 `release/DivergentLibrary-win64.zip`。

### 3. 其他文件與進階設定
* 使用 Docker Compose 啟動完整資料庫與排程服務可參考 [docker-compose.yml](docker-compose.yml)。
* 專案開發文件與架構說明放在 [docs/](docs/) 目錄下。
