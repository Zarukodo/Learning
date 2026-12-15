from __future__ import annotations

import argparse
import getpass
import json
import os
import shutil
import sqlite3
import sys
import urllib.request
from datetime import datetime
from pathlib import Path

from passlib.context import CryptContext

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def _is_app_running(data_dir: Path) -> int | None:
    running_file = data_dir / "running.json"
    if not running_file.is_file():
        return None
    try:
        info = json.loads(running_file.read_text(encoding="utf-8"))
        port = int(info.get("port", 0))
        if port > 0:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=0.8) as resp:
                if resp.status == 200:
                    return port
    except Exception:
        pass
    return None


def _clean_path_input(raw: str) -> Path:
    cleaned = raw.lstrip("\ufeff").strip().strip('"').strip("'").strip()
    return Path(cleaned).expanduser().resolve()


def _resolve_target_dir(cli_target: str | None) -> Path:
    if cli_target:
        target = _clean_path_input(cli_target)
        if not target.exists():
            raise SystemExit(f"[錯誤] 找不到目標資料夾：{target}")
        nested = target / "LearningLibrary-win64"
        if not (target / "LearningLibrary.exe").is_file() and (nested / "LearningLibrary.exe").is_file():
            print(f"[提示] 自動偵測到子資料夾內有 LearningLibrary.exe，改用：{nested}")
            return nested
        return target

    while True:
        raw = input("請輸入新安裝版本的根目錄資料夾位址（例如 D:\\Apps\\LearningLibrary-win64）：")
        if not raw.strip():
            print("[提示] 請輸入有效的資料夾路徑。")
            continue
        target = _clean_path_input(raw)
        if not target.exists() or not target.is_dir():
            print(f"[錯誤] 找不到資料夾：{target}，請重新輸入。")
            continue

        nested = target / "LearningLibrary-win64"
        if not (target / "LearningLibrary.exe").is_file() and (nested / "LearningLibrary.exe").is_file():
            ans = input(
                f"偵測到您輸入的是上層資料夾，裡面的「{nested}」才包含 LearningLibrary.exe。\n"
                "要直接套用到該資料夾嗎？[Y/n] "
            ).strip().lower()
            if ans in {"", "y", "yes"}:
                return nested

        if not (target / "LearningLibrary.exe").is_file() and not (target / "data").is_dir():
            ans = input(
                f"注意：在「{target}」底下沒有看到 LearningLibrary.exe 或 data/ 資料夾。\n"
                "確定這是新安裝版本的根目錄嗎？（Docker 掛載目錄或尚未啟動過的資料夾可選 y）[y/N] "
            ).strip().lower()
            if ans not in {"y", "yes"}:
                continue

        return target


def _prompt_password(email: str, cli_password: str | None) -> str:
    if cli_password is not None:
        if len(cli_password) < 6 or len(cli_password) > 128:
            raise SystemExit("[錯誤] 密碼長度必須介於 6 到 128 個字元之間。")
        return cli_password

    while True:
        pw1 = getpass.getpass(f"請為帳號「{email}」設定新版本的登入密碼（至少 6 碼，輸入時不顯示）：")
        if len(pw1) < 6 or len(pw1) > 128:
            print("[錯誤] 密碼長度需介於 6 到 128 個字元之間，請重試。")
            continue
        pw2 = getpass.getpass("請再輸入一次密碼確認：")
        if pw1 != pw2:
            print("[錯誤] 兩次輸入的密碼不一致，請重試。")
            continue
        return pw1


def _copy_sqlite_clean(src_db: Path, dst_db: Path) -> None:
    dst_db.parent.mkdir(parents=True, exist_ok=True)
    for suffix in ("-wal", "-shm"):
        stale = Path(f"{dst_db}{suffix}")
        if stale.exists():
            stale.unlink()

    src_conn = sqlite3.connect(str(src_db), timeout=15.0)
    try:
        dst_conn = sqlite3.connect(str(dst_db), timeout=15.0)
        try:
            src_conn.backup(dst_conn)
            dst_conn.commit()
        finally:
            dst_conn.close()
    finally:
        src_conn.close()


def _convert_google_accounts(
    target_db: Path,
    cli_password: str | None,
    keep_google_sub: bool,
) -> tuple[list[dict[str, str]], int]:
    conn = sqlite3.connect(str(target_db), timeout=15.0)
    conn.row_factory = sqlite3.Row
    try:
        users = conn.execute(
            "SELECT id, email, display_name, password_hash, google_sub FROM users ORDER BY created_at"
        ).fetchall()
        papers_count = conn.execute("SELECT COUNT(*) FROM papers").fetchone()[0]

        converted: list[dict[str, str]] = []
        accounts_to_convert = [
            u for u in users if (not (u["password_hash"] or "").strip()) or bool(u["google_sub"])
        ]

        if not accounts_to_convert:
            print("[資訊] 資料庫中沒有需要轉換的 Google / 無密碼帳號，所有帳號皆已具備內建密碼格式。")
            return converted, int(papers_count)

        print("")
        print("偵測到以下需要轉換為 APP 內建帳號格式（Email + 密碼）的帳號：")
        for u in accounts_to_convert:
            user_papers = conn.execute(
                "SELECT COUNT(*) FROM papers WHERE user_id = ?", (u["id"],)
            ).fetchone()[0]
            mode = "Google 帳號" if u["google_sub"] else "無密碼帳號"
            print(f"  - {u['email']} ({u['display_name']}) [{mode}，共 {user_papers} 篇文獻]")
        print("")

        shared_password: str | None = None
        if cli_password is not None:
            shared_password = _prompt_password("", cli_password)

        for u in accounts_to_convert:
            email = u["email"]
            if shared_password is not None:
                pw = shared_password
            elif u["password_hash"] and not u["google_sub"]:
                continue
            else:
                if u["password_hash"]:
                    # Already has a password (e.g. linked account); keep existing unless user wants to reset.
                    ans = input(
                        f"帳號「{email}」已有密碼且同時綁定 Google，要保留原密碼只解除 Google 綁定嗎？[Y/n] "
                    ).strip().lower()
                    if ans in {"", "y", "yes"}:
                        if not keep_google_sub:
                            conn.execute("UPDATE users SET google_sub = NULL WHERE id = ?", (u["id"],))
                        converted.append({"email": email, "status": "保留原密碼並轉為純內建帳號"})
                        continue
                pw = _prompt_password(email, None)

            pw_hash = hash_password(pw)
            if keep_google_sub:
                conn.execute(
                    "UPDATE users SET password_hash = ? WHERE id = ?",
                    (pw_hash, u["id"]),
                )
            else:
                conn.execute(
                    "UPDATE users SET password_hash = ?, google_sub = NULL WHERE id = ?",
                    (pw_hash, u["id"]),
                )
            converted.append({"email": email, "status": "已設定內建密碼並移除 Google 綁定"})

        conn.commit()
        return converted, int(papers_count)
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="將開發版資料庫與檔案複製到新安裝的 LearningLibrary，並把 Google 帳號轉為內建帳密格式。"
    )
    parser.add_argument("--target", help="新安裝版本的根目錄資料夾路徑")
    parser.add_argument("--password", help="自動為待轉換帳號設定的登入密碼（至少 6 碼）")
    parser.add_argument(
        "--keep-google-sub",
        action="store_true",
        help="設定密碼時保留原本的 google_sub 欄位（預設會設為 NULL 以完全符合內建帳號格式）",
    )
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parents[1]
    src_data_dir = repo_root / "apps" / "api" / "data"
    src_db = src_data_dir / "academic_nebula.db"
    src_storage = src_data_dir / "storage"

    if not src_db.is_file():
        raise SystemExit(f"[錯誤] 找不到開發版資料庫：{src_db}")

    print("=" * 64)
    print("  LearningLibrary 開發版資料遷移工具 (Dev -> Release)")
    print("=" * 64)
    print(f"開發版資料來源：{src_data_dir}")
    print("（注意：本腳本只會修改複製到新資料夾的副本，不會改動開發版原資料庫）")
    print("")

    dev_port = _is_app_running(src_data_dir)
    if dev_port is not None:
        print(f"[提醒] 偵測到開發版後端正在 port {dev_port} 執行。")
        print("       腳本會使用 SQLite 線上備份確保一致性，但建議仍先關閉後端以確保最新寫入已落盤。")

    target_root = _resolve_target_dir(args.target)
    target_data_dir = target_root / "data"
    target_db = target_data_dir / "academic_nebula.db"
    target_storage = target_data_dir / "storage"

    target_port = _is_app_running(target_data_dir)
    if target_port is not None:
        raise SystemExit(
            f"[錯誤] 偵測到目標資料夾的 LearningLibrary 正在執行中 (port {target_port})。\n"
            "請先完全關閉該應用程式視窗後，再重新執行本腳本。"
        )

    target_data_dir.mkdir(parents=True, exist_ok=True)
    if target_db.is_file():
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        backup_db = target_data_dir / f"academic_nebula.db.bak_{stamp}"
        shutil.copy2(target_db, backup_db)
        print(f"[備份] 目標資料夾已有舊資料庫，已自動備份至：{backup_db}")

    print(f"[1/3] 正在安全匯出資料庫至：{target_db}")
    _copy_sqlite_clean(src_db, target_db)

    print(f"[2/3] 正在將目標資料庫的 Google 帳號轉換為 APP 內建帳號格式...")
    converted, papers_count = _convert_google_accounts(
        target_db,
        cli_password=args.password,
        keep_google_sub=args.keep_google_sub,
    )

    print(f"[3/3] 正在複製上傳檔案 (storage/) 至：{target_storage}")
    if src_storage.is_dir():
        shutil.copytree(src_storage, target_storage, dirs_exist_ok=True)
    else:
        target_storage.mkdir(parents=True, exist_ok=True)

    print("")
    print("=" * 64)
    print("  遷移完成！")
    print("=" * 64)
    print(f"目標根目錄：{target_root}")
    print(f"目標資料庫：{target_db}（共 {papers_count} 篇文獻）")
    print(f"檔案儲存區：{target_storage}")
    if converted:
        print("已轉換帳號（請使用以下 Email 與您剛設定的密碼登入新版本）：")
        for item in converted:
            print(f"  * {item['email']} -> {item['status']}")
    print("提醒：目標資料夾的 .env 未被覆蓋（首次啟動時會自動產生正式環境用 .env）。")
    print("      開發版原資料庫保持不變，您仍可在開發模式繼續使用 Google 登入。")


if __name__ == "__main__":
    main()
