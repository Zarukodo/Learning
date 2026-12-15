"""Local CLI helper to set or reset a user's built-in password in the configured database."""

from __future__ import annotations

import argparse
import asyncio
import getpass
import sys

from sqlalchemy import select

from app.core.database import AsyncSessionLocal, init_db
from app.core.security import hash_password
from app.models.user import User


async def _reset_password_async(email: str, new_password: str) -> int:
    await init_db()
    norm_email = email.strip().lower()
    async with AsyncSessionLocal() as db:
        user = (await db.execute(select(User).where(User.email == norm_email))).scalar_one_or_none()
        if not user:
            print(f"[Error] No account found for email: {norm_email}", file=sys.stderr)
            return 1
        user.password_hash = hash_password(new_password)
        await db.commit()
        print(f"[OK] Password updated for {user.email} (user_id={user.id}).")
        return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Reset a local LearningLibrary account password")
    parser.add_argument("--email", required=True, help="Account email address")
    parser.add_argument("--password", default="", help="New password (min 6 chars); prompted if omitted")
    args = parser.parse_args()

    pwd = args.password
    if not pwd:
        pwd = getpass.getpass("New password (min 6 chars): ")
        confirm = getpass.getpass("Confirm new password: ")
        if pwd != confirm:
            print("[Error] Passwords do not match.", file=sys.stderr)
            raise SystemExit(1)

    if len(pwd) < 6:
        print("[Error] Password must be at least 6 characters.", file=sys.stderr)
        raise SystemExit(1)

    raise SystemExit(asyncio.run(_reset_password_async(args.email, pwd)))


if __name__ == "__main__":
    main()
