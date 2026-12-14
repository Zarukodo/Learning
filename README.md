# LearningLibrary（發散思維的個人書庫）

這是一個可以架在自己電腦上的論文與資料閱讀工具。你可以把 PDF、Word、EPUB 或網路文章／YouTube 連結匯入進來，用自己設定的 AI 模型（Gemini、OpenAI、Anthropic 或本機 Ollama）幫你用白話整理重點、對照過去讀過的資料、推薦跨領域相關文章，並記錄個人筆記。

所有檔案與資料都只存在你自己的電腦裡。

---

## 安裝與使用

### 方式一：Windows 桌面免安裝版（推薦一般使用者）

支援 **Windows 10 / 11（64 位元）**，**不需要安裝 Python、Node.js 或資料庫**：

1. **下載與解壓縮**
   到右側的 [Releases](https://github.com/Zarukodo/Learning/releases) 頁面下載最新的 `LearningLibrary-win64.zip`，解壓縮後會自動產生一個完整的 `LearningLibrary-win64` 資料夾（不用擔心檔案散落）。
2. **建立捷徑並啟動**
   進入資料夾，雙擊 `LearningLibrary.exe`（也可以對它按右鍵建立桌面捷徑，之後直接從桌面點圖示啟動）。
   * 如果 Windows 跳出「已保護您的電腦」藍色畫面，點「**其他資訊**」→「**仍要執行**」即可（因為沒有買付費軟體簽章，這是正常現象）。
3. **開始使用**
   * 啟動後會直接開啟獨立的應用程式視窗（沒有黑色終端機視窗，也沒有瀏覽器網址列），使用完畢直接關掉視窗就會自動停止背景服務。
   * 第一次開啟請先註冊一個本機帳號，登入後到「**AI 設定**」填入你自己的 API Key（或接本機免費的 Ollama），就能開始上傳文件與使用 AI 功能。
4. **資料保存與更新**
   * 上傳的檔案、資料庫與設定都會存在同一個資料夾底下的 `data/` 和 `.env`。
   * 以後如果要更新版本，把舊資料夾的 `data/` 和 `.env` 複製到新版本資料夾覆蓋即可，原本的資料不會不見。

### 方式二：Docker（Mac / Linux / Windows / NAS 通用）

如果電腦已經裝好 **Docker Desktop**（支援 Intel/AMD 與 Apple M 系列晶片），只要執行這一行指令就會自動下載並啟動：

```bash
docker run -d --name learning-library -p 8000:8000 -v ./data:/app/data ghcr.io/zarukodo/learning-library:latest
```

啟動後**Docker 不會自動幫你開網頁**，請自己打開瀏覽器輸入以下網址進入：

```text
http://localhost:8000
```

* 想查看啟動狀況或連線網址提示，可執行：`docker logs learning-library`
* 資料會自動保存在你執行指令當下資料夾裡的 `data/`。

---

## 設定免費本地 AI（Ollama 教學）

如果不想花錢買雲端 API，可以在自己電腦安裝 **Ollama** 來免費跑本地模型：

1. **安裝 Ollama 並下載模型**
   * 前往 [ollama.com](https://ollama.com) 下載並安裝 Ollama，確認軟體已經在電腦執行中。
   * 打開終端機下載模型（建議依電腦記憶體選擇對話模型，例如 16GB 以上可抓 `qwen2.5:14b`，較省記憶體可抓 `qwen2.5:7b`；若要搭配推薦搜尋建議再抓一個向量模型 `bge-m3`）：
     ```bash
     ollama pull qwen2.5:14b
     ollama pull bge-m3
     ```
2. **到網頁「AI 設定」連線**
   * 登入書庫後，點擊上方導覽列的「**AI 設定**」，找到「**全平台 API 設定**」底下的「**本地 Ollama**」。
   * **網址（Base URL）填法**：
     * 如果你是用 **Windows 免安裝版** 或 **本機直接啟動**：保留預設的 `http://localhost:11434` 即可。
     * 如果你是用 **Docker 啟動**：容器內看不到 `localhost`，請將網址改成 `http://host.docker.internal:11434`（同時在主機啟動 Ollama 前需設定環境變數 `OLLAMA_HOST=0.0.0.0`，讓容器可以連進來）。
   * 點擊「**測試連線**」確認顯示成功，並按旁邊的重新整理圖示抓出你剛下載的模型。
3. **指定各任務使用本地模型**
   * 往下滑到「**細分任務指派 AI**」，把各個項目改選為「**本地 Ollama**」與你下載的模型（建議文章理解選 `qwen2.5:14b` / `qwen2.5:7b`，兩個 Embedding 欄位選 `bge-m3`）。
   * 最後一定要點擊頁面最下方的「**儲存所有設定**」才會生效。

---

## 想要自行修改或開發

### 1. 本機開發環境啟動

需要預先安裝 **Python 3.11+** 與 **Node.js 18+**。

#### 首次安裝套件（只需執行一次）

**Windows（PowerShell 或 CMD，從專案根目錄執行）：**
```powershell
cd apps/api
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
cd ..\web
npm install
```

**macOS / Linux：**
```bash
cd apps/api
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cd ../web
npm install
```

#### 平常啟動開發模式（請開兩個終端機視窗，都從專案根目錄開始）

**終端機 1 — 啟動後端 (`apps/api`)：**
```powershell
cd apps/api
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```
*(macOS / Linux 請執行：`cd apps/api && .venv/bin/uvicorn app.main:app --reload --port 8000`)*

**終端機 2 — 啟動前端 (`apps/web`)：**
```powershell
cd apps/web
npm run dev
```

兩個都啟動後，打開瀏覽器前往 `http://localhost:5173` 即可。

### 2. 重新打包 Windows 免安裝版
改完程式碼後如果想自己重新產出壓縮檔，執行：
```powershell
.\scripts\build_portable.ps1
```
打包好的檔案會放在 `release/LearningLibrary-win64.zip`。

### 3. 其他文件與進階設定
* 使用 Docker Compose 啟動完整資料庫與排程服務可參考 [docker-compose.yml](docker-compose.yml)。
* 專案開發文件與架構說明放在 [docs/](docs/) 目錄下。
