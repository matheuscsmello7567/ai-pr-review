"""Demo file for the ai-pr-review dogfooding PR. It has bugs ON PURPOSE.

Do not merge and do not copy: the bot is expected to report them.
"""

import sqlite3
from pathlib import Path

UPLOADS = Path("uploads")


def save_upload(filename: str, data: bytes) -> Path:
    # Bug 1: path traversal, "../../etc/passwd" escapes the uploads folder.
    target = UPLOADS / filename
    target.write_bytes(data)
    return target


def find_user(db: sqlite3.Connection, name: str) -> list[tuple]:
    # Bug 2: SQL injection, the name is pasted into the query.
    return db.execute(f"SELECT id, email FROM users WHERE name = '{name}'").fetchall()


def average(values: list[float]) -> float:
    # Bug 3: ZeroDivisionError on an empty list.
    return sum(values) / len(values)
