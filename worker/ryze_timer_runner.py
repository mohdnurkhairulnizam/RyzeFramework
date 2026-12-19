#!/usr/bin/env python3
"""Local durable timer runner for Ryze; stdlib only, fixed loopback API only.

Timers are persisted in a private local SQLite database. At expiry, the runner
submits the supplied follow-up text as a synthetic, same-chat private inbound
message to Ryze's existing authenticated worker API. Ryze remains responsible
for owner authorization, LLM session continuity, tool policy, and Telegram send.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hmac
import http.server
import json
import os
import re
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Callable

API_BASE = "http://127.0.0.1:3777"
INBOUND_PATH = "/api/worker/v1/inbound"
MAX_PROMPT_CHARS = 5000
MAX_TIMER_SECONDS = 30 * 24 * 60 * 60
MAX_DELIVERY_LAG_SECONDS = 24 * 60 * 60
MAX_RESPONSE_BYTES = 8192
TIMER_API_HOST = "127.0.0.1"
TIMER_API_PORT = 3778
TIMER_API_PREFIX = "/api/timers/v1/"
TIMER_ACK_PATH = TIMER_API_PREFIX + "ack"


def default_db_path() -> Path:
    root = os.environ.get("LOCALAPPDATA") or os.environ.get("XDG_DATA_HOME")
    if root:
        base = Path(root) / ("RyzeFramework" if os.name == "nt" else "ryzeframework") / "timer-runner"
    else:
        base = Path.home() / ".local" / "share" / "ryzeframework" / "timer-runner"
    return base / "timers.sqlite3"


def parse_delay(value: str) -> int:
    match = re.fullmatch(r"\s*(\d+)\s*(s|sec(?:ond)?s?|m|min(?:ute)?s?|h|hours?|d|days?)\s*", value, re.IGNORECASE)
    if not match:
        raise ValueError("Use a delay such as 10s, 5min, 1h, or 1d.")
    amount = int(match.group(1))
    unit = match.group(2).lower()
    factor = 1 if unit.startswith("s") else 60 if unit.startswith("m") else 3600 if unit.startswith("h") else 86400
    seconds = amount * factor
    if seconds <= 0 or seconds > MAX_TIMER_SECONDS:
        raise ValueError("Timer duration must be between 1 second and 30 days.")
    return seconds


def parse_local_clock(value: str, now_epoch: float | None = None) -> float:
    """Resolve a local clock such as 05:00, 5am, or tomorrow 5.30pm."""
    match = re.fullmatch(r"\s*(?:(tomorrow)\s+)?(\d{1,2})(?:(?::|\.)(\d{2}))?\s*(am|pm)?\s*", value, re.IGNORECASE)
    if not match:
        raise ValueError("Use a local clock time such as 05:00, 5am, or tomorrow 5:30pm.")
    tomorrow = bool(match.group(1))
    hour, minute = int(match.group(2)), int(match.group(3) or 0)
    suffix = (match.group(4) or "").lower()
    if minute > 59 or (suffix and not 1 <= hour <= 12) or (not suffix and hour > 23):
        raise ValueError("That is not a valid local time.")
    if suffix:
        hour = hour % 12 + (12 if suffix == "pm" else 0)
    now_epoch = time.time() if now_epoch is None else now_epoch
    now_local = dt.datetime.fromtimestamp(now_epoch)
    candidate = dt.datetime.combine(now_local.date(), dt.time(hour, minute))
    if tomorrow:
        candidate += dt.timedelta(days=1)
    due_epoch = candidate.timestamp()
    if not tomorrow and due_epoch <= now_epoch:
        candidate += dt.timedelta(days=1)
        due_epoch = candidate.timestamp()
    return due_epoch


def validate_target(chat_id: str, sender_id: str, is_group: bool = False) -> tuple[str, str]:
    chat_id, sender_id = chat_id.strip(), sender_id.strip()
    if not re.fullmatch(r"-?\d{1,32}", chat_id) or not re.fullmatch(r"\d{1,32}", sender_id):
        raise ValueError("Telegram chat and sender IDs must be numeric Telegram IDs.")
    if is_group:
        if not chat_id.startswith("-"):
            raise ValueError("Group timers must use a negative Telegram group chat ID.")
    elif chat_id.startswith("-") or chat_id != sender_id:
        raise ValueError("Private timers must target the sender's same private chat.")
    return chat_id, sender_id


def validate_sender_username(value: object | None) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("Telegram sender username is invalid.")
    username = value.strip().removeprefix("@").lower()
    if not re.fullmatch(r"[a-z0-9_]{5,32}", username):
        raise ValueError("Telegram sender username is invalid.")
    return username


def message_id_for_now() -> str:
    # Ryze's worker API requires a numeric message ID and deduplicates retries
    # by worker ID/chat/message tuple. Reuse this value for every retry.
    return str(time.time_ns())


class SingleInstanceLock:
    def __init__(self, path: Path):
        self.path = path
        self.handle = None

    def acquire(self) -> bool:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.handle = self.path.open("a+b")
        try:
            if os.name == "nt":
                import msvcrt
                self.handle.seek(0)
                if self.path.stat().st_size == 0:
                    self.handle.write(b"0")
                    self.handle.flush()
                self.handle.seek(0)
                msvcrt.locking(self.handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except (OSError, BlockingIOError):
            self.handle.close()
            self.handle = None
            return False

    def release(self) -> None:
        if not self.handle:
            return
        try:
            if os.name == "nt":
                import msvcrt
                self.handle.seek(0)
                msvcrt.locking(self.handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.handle.fileno(), fcntl.LOCK_UN)
        finally:
            self.handle.close()
            self.handle = None


class TimerStore:
    def __init__(self, db_path: Path):
        self.db_path = db_path
        db_path.parent.mkdir(parents=True, exist_ok=True)
        if os.name != "nt":
            try:
                os.chmod(db_path.parent, 0o700)
            except OSError:
                pass
        self.db = sqlite3.connect(str(db_path), timeout=10)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA busy_timeout=10000")
        self.db.execute("""CREATE TABLE IF NOT EXISTS timers (
            `timer_id` TEXT PRIMARY KEY,
            `task_id` TEXT NOT NULL DEFAULT '',
            `idempotency_key` TEXT NOT NULL DEFAULT '',
            worker_id TEXT NOT NULL,
            chat_id TEXT NOT NULL,
            sender_id TEXT NOT NULL,
            sender_username TEXT NOT NULL DEFAULT '',
            subadmin_id INTEGER,
            subadmin_version INTEGER,
            is_group INTEGER NOT NULL DEFAULT 0,
            message_id TEXT NOT NULL UNIQUE,
            prompt TEXT NOT NULL,
            due_at REAL NOT NULL,
            expires_at REAL NOT NULL,
            state TEXT NOT NULL CHECK (state IN ('scheduled','sending','delivery_pending','accepted','failed','expired','cancelled')),
            attempts INTEGER NOT NULL DEFAULT 0,
            last_error TEXT,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        )
        """)
        columns = {row[1] for row in self.db.execute("PRAGMA table_info(timers)")}
        if "sender_username" not in columns:
            self.db.execute("ALTER TABLE timers ADD COLUMN sender_username TEXT NOT NULL DEFAULT ''")
        if "subadmin_id" not in columns:
            self.db.execute("ALTER TABLE timers ADD COLUMN subadmin_id INTEGER")
        if "subadmin_version" not in columns:
            self.db.execute("ALTER TABLE timers ADD COLUMN subadmin_version INTEGER")
        if "is_group" not in columns:
            self.db.execute("ALTER TABLE timers ADD COLUMN is_group INTEGER NOT NULL DEFAULT 0")
        if "task_id" not in columns:
            self.db.execute("ALTER TABLE timers ADD COLUMN task_id TEXT NOT NULL DEFAULT ''")
        if "idempotency_key" not in columns:
            self.db.execute("ALTER TABLE timers ADD COLUMN idempotency_key TEXT NOT NULL DEFAULT ''")
        self.db.execute("CREATE UNIQUE INDEX IF NOT EXISTS timers_idempotency_uq ON timers(worker_id, idempotency_key) WHERE idempotency_key <> ''")
        self.db.commit()
        if os.name != "nt":
            try:
                os.chmod(db_path, 0o600)
            except OSError:
                pass

    def close(self) -> None:
        self.db.close()

    def schedule(self, *, worker_id: str, chat_id: str, sender_id: str, prompt: str,
                 due_at: float, now: float | None = None, subadmin_id: int | None = None,
                 subadmin_version: int | None = None, is_group: bool = False,
                 timer_id: str | None = None, task_id: str | None = None,
                 idempotency_key: str | None = None, sender_username: str | None = None) -> str:
        chat_id, sender_id = validate_target(chat_id, sender_id, is_group)
        sender_username = validate_sender_username(sender_username)
        if (subadmin_id is None) != (subadmin_version is None) or (subadmin_id is not None and (subadmin_id <= 0 or subadmin_version is None or subadmin_version <= 0)):
            raise ValueError("Sub-admin timer identity must include a positive membership ID and version.")
        prompt = prompt.strip()
        if not prompt or len(prompt) > MAX_PROMPT_CHARS or "\x00" in prompt:
            raise ValueError(f"Follow-up prompt must contain 1–{MAX_PROMPT_CHARS} characters and no NUL bytes.")
        if not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", worker_id):
            raise ValueError("Worker ID is invalid.")
        if timer_id is None: timer_id = uuid.uuid4().hex
        if task_id is None: task_id = uuid.uuid4().hex
        if idempotency_key is None: idempotency_key = uuid.uuid4().hex
        if not re.fullmatch(r"[A-Za-z0-9_-]{8,100}", timer_id) or not re.fullmatch(r"[A-Za-z0-9_-]{8,100}", task_id) or not re.fullmatch(r"[A-Za-z0-9._:-]{8,160}", idempotency_key):
            raise ValueError("Timer, task, and idempotency identities are invalid.")
        now = time.time() if now is None else now
        if due_at <= now or due_at - now > MAX_TIMER_SECONDS:
            raise ValueError("Timer must be in the future and no more than 30 days away.")
        existing = self.db.execute("SELECT * FROM timers WHERE timer_id=? OR (worker_id=? AND idempotency_key=?)", (timer_id, worker_id, idempotency_key)).fetchone()
        if existing:
            same = (existing["task_id"] == task_id and existing["worker_id"] == worker_id and existing["chat_id"] == chat_id and existing["sender_id"] == sender_id and existing["prompt"] == prompt and abs(existing["due_at"] - due_at) < 0.001 and existing["idempotency_key"] == idempotency_key and existing["sender_username"] in ("", sender_username or ""))
            if not same:
                raise ValueError("Conflicting duplicate timer definition.")
            if not existing["sender_username"] and sender_username:
                self.db.execute("UPDATE timers SET sender_username=? WHERE timer_id=?", (sender_username, existing["timer_id"]))
                self.db.commit()
            return existing["timer_id"]
        self.db.execute(
            "INSERT INTO timers(timer_id,task_id,idempotency_key,worker_id,chat_id,sender_id,sender_username,subadmin_id,subadmin_version,is_group,message_id,prompt,due_at,expires_at,state,attempts,last_error,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (timer_id, task_id, idempotency_key, worker_id, chat_id, sender_id, sender_username or "", subadmin_id, subadmin_version, int(is_group), message_id_for_now(), prompt, due_at,
             due_at + MAX_DELIVERY_LAG_SECONDS, "scheduled", 0, None, now, now),
        )
        self.db.commit()
        return timer_id

    def list_timers(self) -> list[sqlite3.Row]:
        return list(self.db.execute("SELECT timer_id,chat_id,due_at,state,attempts,last_error FROM timers ORDER BY due_at"))

    def list_for_target(self, chat_id: str, sender_id: str, subadmin_id: int | None = None,
                        subadmin_version: int | None = None, is_group: bool = False) -> list[sqlite3.Row]:
        chat_id, sender_id = validate_target(chat_id, sender_id, is_group)
        if (subadmin_id is None) != (subadmin_version is None):
            raise ValueError("Sub-admin timer identity must include both membership ID and version.")
        if subadmin_id is None:
            return list(self.db.execute(
                "SELECT timer_id,chat_id,due_at,state,attempts,last_error FROM timers WHERE chat_id=? AND sender_id=? AND is_group=? AND subadmin_id IS NULL AND subadmin_version IS NULL ORDER BY due_at",
                (chat_id, sender_id, int(is_group)),
            ))
        return list(self.db.execute(
            "SELECT timer_id,chat_id,due_at,state,attempts,last_error FROM timers WHERE chat_id=? AND sender_id=? AND is_group=? AND subadmin_id=? AND subadmin_version=? ORDER BY due_at",
            (chat_id, sender_id, int(is_group), subadmin_id, subadmin_version),
        ))

    def cancel(self, timer_id: str) -> bool:
        result = self.db.execute("UPDATE timers SET state='cancelled',updated_at=? WHERE timer_id=? AND state='scheduled'", (time.time(), timer_id))
        self.db.commit()
        return result.rowcount == 1

    def cancel_for_target(self, timer_id: str, chat_id: str, sender_id: str,
                          subadmin_id: int | None = None, subadmin_version: int | None = None,
                          is_group: bool = False) -> bool:
        chat_id, sender_id = validate_target(chat_id, sender_id, is_group)
        if (subadmin_id is None) != (subadmin_version is None):
            raise ValueError("Sub-admin timer identity must include both membership ID and version.")
        generation_sql = "subadmin_id IS NULL AND subadmin_version IS NULL" if subadmin_id is None else "subadmin_id=? AND subadmin_version=?"
        args: tuple = (time.time(), timer_id, chat_id, sender_id, int(is_group)) if subadmin_id is None else (time.time(), timer_id, chat_id, sender_id, int(is_group), subadmin_id, subadmin_version)
        result = self.db.execute(
            f"UPDATE timers SET state='cancelled',updated_at=? WHERE timer_id=? AND chat_id=? AND sender_id=? AND is_group=? AND {generation_sql} AND state='scheduled'",
            args,
        )
        self.db.commit()
        return result.rowcount == 1

    def claim_due(self, now: float) -> sqlite3.Row | None:
        self.db.execute("BEGIN IMMEDIATE")
        try:
            self.db.execute("UPDATE timers SET state='expired',last_error='Ryze was unavailable for more than 24 hours after the due time.',updated_at=? WHERE state='scheduled' AND expires_at<=?", (now, now))
            row = self.db.execute("SELECT * FROM timers WHERE state='scheduled' AND due_at<=? ORDER BY due_at LIMIT 1", (now,)).fetchone()
            if row:
                self.db.execute("UPDATE timers SET state='sending',attempts=attempts+1,updated_at=? WHERE timer_id=? AND state='scheduled'", (now, row["timer_id"]))
            self.db.commit()
            return row
        except Exception:
            self.db.rollback()
            raise

    def finish(self, timer_id: str, *, accepted: bool, retry_at: float | None = None, error: str | None = None) -> None:
        if accepted:
            self.db.execute("UPDATE timers SET state='delivery_pending',last_error='Ryze accepted the timer inbound request; Telegram delivery acknowledgement is pending.',updated_at=? WHERE timer_id=? AND state='sending'", (time.time(), timer_id))
        elif retry_at is not None:
            self.db.execute("UPDATE timers SET state='scheduled',due_at=?,last_error=?,updated_at=? WHERE timer_id=? AND state='sending'", (retry_at, (error or "temporary local delivery failure")[:160], time.time(), timer_id))
        else:
            self.db.execute("UPDATE timers SET state='failed',last_error=?,updated_at=? WHERE timer_id=? AND state='sending'", ((error or "delivery rejected")[:160], time.time(), timer_id))
        self.db.commit()

    def acknowledge_delivery(self, timer_id: str, *, task_id: str, idempotency_key: str, telegram_message_id: str, content_hash: str) -> None:
        if not re.fullmatch(r"\d{1,32}", str(telegram_message_id)):
            raise ValueError("Telegram delivery message ID is invalid.")
        if not re.fullmatch(r"[a-f0-9]{64}", str(content_hash)):
            raise ValueError("Telegram delivery content hash is invalid.")
        changed = self.db.execute(
            "UPDATE timers SET state='accepted',last_error=NULL,updated_at=? WHERE timer_id=? AND task_id=? AND idempotency_key=? AND state='delivery_pending'",
            (time.time(), timer_id, task_id, idempotency_key),
        )
        if changed.rowcount != 1:
            raise ValueError("Timer is not awaiting a Telegram delivery acknowledgement.")
        self.db.commit()

    def recover_interrupted(self) -> None:
        # A POST that completed before a crash will be deduplicated by the same
        # worker/chat/message ID if retried. This avoids duplicate Telegram sends.
        self.db.execute("UPDATE timers SET state='scheduled',due_at=?,last_error='Runner restarted; delivery will be retried safely.',updated_at=? WHERE state='sending'", (time.time(), time.time()))
        self.db.commit()


def build_payload(row: sqlite3.Row) -> dict:
    payload = {
        "workerId": row["worker_id"],
        "chatId": row["chat_id"],
        "senderId": row["sender_id"],
        "senderName": "Ryze timer",
        "text": row["prompt"],
        "messageId": row["message_id"],
        "isPrivate": not bool(row["is_group"]),
        "isGroup": bool(row["is_group"]),
        "source": "timer",
        "timerId": row["timer_id"],
        "timerTaskId": row["task_id"],
        "timerIdempotencyKey": row["idempotency_key"],
    }
    if row["sender_username"]:
        payload["senderUsername"] = row["sender_username"]
    if row["subadmin_id"] is not None and row["subadmin_version"] is not None:
        payload["timerSubadminId"] = row["subadmin_id"]
        payload["timerSubadminVersion"] = row["subadmin_version"]
    return payload


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def submit_due(row: sqlite3.Row, token: str, *, opener: Callable | None = None) -> tuple[str, str | None]:
    if not token or len(token) > 512 or "\r" in token or "\n" in token:
        return "failed", "worker authentication is not configured"
    body = json.dumps(build_payload(row), separators=(",", ":")).encode("utf-8")
    request = urllib.request.Request(
        API_BASE + INBOUND_PATH,
        data=body,
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    try:
        open_url = opener or urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect()).open
        with open_url(request, timeout=150) as response:
            status = int(response.status)
            response_body = response.read(MAX_RESPONSE_BYTES)
        if status != 202:
            if 500 <= status < 600 or status in (408, 429):
                return "retry", f"local Ryze API returned HTTP {status}"
            return "failed", f"local Ryze API rejected timer with HTTP {status}"
        try:
            data = json.loads(response_body or b"{}")
        except ValueError:
            return "retry", "local Ryze API returned unreadable acknowledgment"
        if data.get("accepted") is True and data.get("ignored") is not True:
            return "accepted", None
        return "failed", "local Ryze API did not accept this authorized Telegram timer"
    except urllib.error.HTTPError as exc:
        if exc.code >= 500 or exc.code in (408, 429):
            return "retry", f"local Ryze API returned HTTP {exc.code}"
        return "failed", f"local Ryze API rejected timer with HTTP {exc.code}"
    except (OSError, TimeoutError, urllib.error.URLError):
        return "retry", "Ryze localhost endpoint is unavailable"


def create_timer_api_server(database: Path, token: str, host: str = TIMER_API_HOST, port: int = TIMER_API_PORT):
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args) -> None:
            # Do not emit prompt bodies, IDs, or credentials through HTTP access logs.
            return

        def send_json(self, status: int, payload: dict) -> None:
            encoded = json.dumps(payload, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(encoded)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(encoded)

        def do_GET(self) -> None:
            if self.client_address[0] not in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
                return self.send_json(403, {"status": "unavailable"})
            if self.path != TIMER_API_PREFIX + "health":
                return self.send_json(404, {"status": "unavailable"})
            # Deliberately disclose no token, paths, timer content, IDs, or owner data.
            return self.send_json(200, {"service": "ryze_timer_runner", "status": "healthy"})

        def do_POST(self) -> None:
            if self.client_address[0] not in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
                return self.send_json(403, {"error": "local requests only"})
            supplied = self.headers.get("Authorization", "")
            expected = "Bearer " + token
            if not token or not hmac.compare_digest(supplied, expected):
                return self.send_json(401, {"error": "unauthorized"})
            if self.path not in {TIMER_API_PREFIX + "schedule", TIMER_API_PREFIX + "list", TIMER_API_PREFIX + "cancel", TIMER_ACK_PATH}:
                return self.send_json(404, {"error": "not found"})
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length < 1 or length > 8192:
                    return self.send_json(413, {"error": "request size rejected"})
                payload = json.loads(self.rfile.read(length))
                if not isinstance(payload, dict):
                    return self.send_json(400, {"error": "invalid request"})
                is_group = payload.get("isGroup", False)
                if self.path == TIMER_ACK_PATH:
                    store = TimerStore(database)
                    try:
                        allowed = {"timerId", "taskId", "idempotencyKey", "messageId", "contentHash"}
                        if set(payload) != allowed:
                            return self.send_json(400, {"error": "invalid acknowledgement"})
                        store.acknowledge_delivery(str(payload["timerId"]), task_id=str(payload["taskId"]), idempotency_key=str(payload["idempotencyKey"]), telegram_message_id=str(payload["messageId"]), content_hash=str(payload["contentHash"]))
                        return self.send_json(200, {"accepted": True, "timerId": str(payload["timerId"])})
                    finally:
                        store.close()
                if type(is_group) is not bool:
                    return self.send_json(400, {"error": "invalid request"})
                chat_id, sender_id = validate_target(str(payload.get("chatId", "")), str(payload.get("senderId", "")), is_group)
                sender_username = None
                if self.path.endswith("/schedule"):
                    try:
                        sender_username = validate_sender_username(payload.get("senderUsername"))
                    except ValueError:
                        return self.send_json(400, {"error": "invalid request"})
                if self.path.endswith("/cancel"):
                    cancel_allowed = {"chatId", "senderId", "timerId", "isGroup", "timerSubadminId", "timerSubadminVersion"}
                    has_subadmin_id = "timerSubadminId" in payload
                    has_subadmin_version = "timerSubadminVersion" in payload
                    if set(payload) - cancel_allowed or not {"chatId", "senderId", "timerId"}.issubset(payload) or has_subadmin_id != has_subadmin_version:
                        return self.send_json(400, {"error": "invalid request"})
                # Open the database only after request validation so every 400 path releases it (Windows file locks).
                store = TimerStore(database)
                try:
                    if self.path.endswith("/schedule"):
                        allowed = {"workerId", "chatId", "senderId", "senderUsername", "after", "at", "prompt", "isGroup", "timerId", "taskId", "idempotencyKey", "timerSubadminId", "timerSubadminVersion"}
                        if set(payload) - allowed or (bool(payload.get("after")) == bool(payload.get("at"))) or not {"timerId", "taskId", "idempotencyKey"}.issubset(payload):
                            return self.send_json(400, {"error": "invalid request"})
                        has_subadmin_id = "timerSubadminId" in payload
                        has_subadmin_version = "timerSubadminVersion" in payload
                        if has_subadmin_id != has_subadmin_version:
                            return self.send_json(400, {"error": "invalid request"})
                        subadmin_id = payload.get("timerSubadminId") if has_subadmin_id else None
                        subadmin_version = payload.get("timerSubadminVersion") if has_subadmin_version else None
                        if has_subadmin_id and (type(subadmin_id) is not int or subadmin_id <= 0 or type(subadmin_version) is not int or subadmin_version <= 0):
                            return self.send_json(400, {"error": "invalid request"})
                        worker_id = str(payload.get("workerId", ""))
                        if not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", worker_id):
                            return self.send_json(400, {"error": "invalid request"})
                        now = time.time()
                        due_at = now + parse_delay(str(payload["after"])) if payload.get("after") else parse_local_clock(str(payload["at"]), now)
                        timer_id = store.schedule(worker_id=worker_id, chat_id=chat_id, sender_id=sender_id,
                                                  prompt=str(payload.get("prompt", "")), due_at=due_at, now=now,
                                                  subadmin_id=subadmin_id, subadmin_version=subadmin_version, is_group=is_group,
                                                  timer_id=str(payload["timerId"]), task_id=str(payload["taskId"]),
                                                  idempotency_key=str(payload["idempotencyKey"]), sender_username=sender_username)
                        return self.send_json(202, {"accepted": True, "timerId": timer_id,
                                                    "dueLocal": dt.datetime.fromtimestamp(due_at).astimezone().isoformat(timespec="seconds")})
                    if self.path.endswith("/list"):
                        allowed = {"chatId", "senderId", "isGroup", "timerSubadminId", "timerSubadminVersion"}
                        has_subadmin_id = "timerSubadminId" in payload
                        has_subadmin_version = "timerSubadminVersion" in payload
                        if set(payload) - allowed or has_subadmin_id != has_subadmin_version:
                            return self.send_json(400, {"error": "invalid request"})
                        subadmin_id = payload.get("timerSubadminId") if has_subadmin_id else None
                        subadmin_version = payload.get("timerSubadminVersion") if has_subadmin_version else None
                        if has_subadmin_id and (type(subadmin_id) is not int or subadmin_id <= 0 or type(subadmin_version) is not int or subadmin_version <= 0):
                            return self.send_json(400, {"error": "invalid request"})
                        rows = store.list_for_target(chat_id, sender_id, subadmin_id, subadmin_version, is_group)
                        return self.send_json(200, {"timers": [{
                            "timerId": row["timer_id"],
                            "dueLocal": dt.datetime.fromtimestamp(row["due_at"]).astimezone().isoformat(timespec="seconds"),
                            "state": row["state"], "attempts": row["attempts"],
                        } for row in rows]})
                    allowed = {"chatId", "senderId", "timerId", "isGroup", "timerSubadminId", "timerSubadminVersion"}
                    has_subadmin_id = "timerSubadminId" in payload
                    has_subadmin_version = "timerSubadminVersion" in payload
                    if set(payload) - allowed or not {"chatId", "senderId", "timerId"}.issubset(payload) or has_subadmin_id != has_subadmin_version:
                        return self.send_json(400, {"error": "invalid request"})
                    subadmin_id = payload.get("timerSubadminId") if has_subadmin_id else None
                    subadmin_version = payload.get("timerSubadminVersion") if has_subadmin_version else None
                    if has_subadmin_id and (type(subadmin_id) is not int or subadmin_id <= 0 or type(subadmin_version) is not int or subadmin_version <= 0):
                        return self.send_json(400, {"error": "invalid request"})
                    cancelled = store.cancel_for_target(str(payload["timerId"]), chat_id, sender_id, subadmin_id, subadmin_version, is_group)
                    return self.send_json(200 if cancelled else 404, {"cancelled": cancelled})
                finally:
                    store.close()
            except (ValueError, TypeError, json.JSONDecodeError, sqlite3.Error, OSError):
                return self.send_json(400, {"error": "invalid or unavailable timer request"})

    class LocalThreadingHTTPServer(http.server.ThreadingHTTPServer):
        daemon_threads = True
        allow_reuse_address = True

    if host != TIMER_API_HOST:
        raise ValueError("Timer API host must be the fixed 127.0.0.1 address.")
    return LocalThreadingHTTPServer((host, port), Handler)


def dispatch_once(store: TimerStore, token: str, now: float | None = None,
                  submit: Callable = submit_due) -> bool:
    now = time.time() if now is None else now
    row = store.claim_due(now)
    if row is None:
        return False
    result, error = submit(row, token)
    if result == "accepted":
        store.finish(row["timer_id"], accepted=True)
        print(f"Timer {row['timer_id']} was accepted by Ryze; Telegram delivery remains pending acknowledgement.", flush=True)
    elif result == "retry":
        delay = min(60, 2 ** min(int(row["attempts"]), 6))
        store.finish(row["timer_id"], accepted=False, retry_at=now + delay, error=error)
        print(f"Timer {row['timer_id']} will retry in {delay}s ({error}).", file=sys.stderr, flush=True)
    else:
        store.finish(row["timer_id"], accepted=False, error=error)
        print(f"Timer {row['timer_id']} failed ({error}).", file=sys.stderr, flush=True)
    return True


def command_schedule(args: argparse.Namespace) -> int:
    now = time.time()
    due_at = now + parse_delay(args.after) if args.after else parse_local_clock(args.at, now)
    store = TimerStore(Path(args.database))
    try:
        timer_id = store.schedule(timer_id=uuid.uuid4().hex, task_id=uuid.uuid4().hex, idempotency_key=uuid.uuid4().hex,
                                  worker_id=args.worker_id, chat_id=args.telegram_user_id,
                                  sender_id=args.telegram_user_id, prompt=args.prompt,
                                  due_at=due_at, now=now)
    finally:
        store.close()
    local_due = dt.datetime.fromtimestamp(due_at).astimezone().isoformat(timespec="seconds")
    print(json.dumps({"timerId": timer_id, "dueLocal": local_due, "state": "scheduled"}))
    return 0


def command_list(args: argparse.Namespace) -> int:
    store = TimerStore(Path(args.database))
    try:
        rows = store.list_timers()
        print(json.dumps([{
            "timerId": row["timer_id"], "chatId": row["chat_id"],
            "dueLocal": dt.datetime.fromtimestamp(row["due_at"]).astimezone().isoformat(timespec="seconds"),
            "state": row["state"], "attempts": row["attempts"], "lastError": row["last_error"],
        } for row in rows], indent=2))
    finally:
        store.close()
    return 0


def command_cancel(args: argparse.Namespace) -> int:
    store = TimerStore(Path(args.database))
    try:
        cancelled = store.cancel(args.timer_id)
    finally:
        store.close()
    print("Cancelled." if cancelled else "Timer was not found or is no longer cancellable.")
    return 0 if cancelled else 1


def command_run(args: argparse.Namespace) -> int:
    token = os.environ.get("RYZE_WORKER_TOKEN", "")
    worker_id = os.environ.get("RYZE_WORKER_ID", "primary")
    if not token or len(token) > 512 or "\r" in token or "\n" in token:
        print("RYZE_WORKER_TOKEN is missing or invalid; configure the local Telegram worker first.", file=sys.stderr)
        return 2
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", worker_id):
        print("RYZE_WORKER_ID is invalid.", file=sys.stderr)
        return 2
    if os.environ.get("RYZE_API_BASE_URL", API_BASE).rstrip("/") != API_BASE:
        print("Timer runner accepts only http://127.0.0.1:3777.", file=sys.stderr)
        return 2
    store = TimerStore(Path(args.database))
    lock = SingleInstanceLock(Path(args.database).with_suffix(".lock"))
    if not lock.acquire():
        store.close()
        print("A Ryze timer runner is already active for this database.", file=sys.stderr)
        return 2
    store.recover_interrupted()
    timer_api = create_timer_api_server(Path(args.database), token)
    api_thread = threading.Thread(target=timer_api.serve_forever, name="ryze-timer-api", daemon=True)
    api_thread.start()
    print(f"Ryze timer runner active; database: {args.database}", flush=True)
    try:
        while True:
            if not dispatch_once(store, token):
                time.sleep(args.poll_seconds)
    except KeyboardInterrupt:
        print("Ryze timer runner stopped; scheduled timers remain saved.", flush=True)
        return 0
    finally:
        timer_api.shutdown()
        timer_api.server_close()
        lock.release()
        store.close()


def add_common(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--database", default=str(default_db_path()))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    schedule = commands.add_parser("schedule", help="save a local timer for an authorized Telegram private chat")
    add_common(schedule)
    when = schedule.add_mutually_exclusive_group(required=True)
    when.add_argument("--after", help="countdown: 10s, 5min, 1h, or 1d (maximum 30 days)")
    when.add_argument("--at", help="local wall clock: 05:00, 5am, 5:30pm, or tomorrow 5.30am; if passed, schedule next day")
    schedule.add_argument("--telegram-user-id", required=True, help="numeric Telegram ID; target is restricted to the same private chat")
    schedule.add_argument("--prompt", required=True, help="follow-up text to submit to Ryze when the timer expires")
    schedule.add_argument("--worker-id", default=os.environ.get("RYZE_WORKER_ID", "primary"))
    schedule.set_defaults(func=command_schedule)
    listing = commands.add_parser("list", help="show saved timers without displaying prompt text")
    add_common(listing)
    listing.set_defaults(func=command_list)
    cancel = commands.add_parser("cancel", help="cancel a timer that has not started delivery")
    add_common(cancel)
    cancel.add_argument("timer_id")
    cancel.set_defaults(func=command_cancel)
    run = commands.add_parser("run", help="start the background dispatcher")
    add_common(run)
    run.add_argument("--poll-seconds", type=float, default=1.0)
    run.set_defaults(func=command_run)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if getattr(args, "poll_seconds", 1) <= 0 or getattr(args, "poll_seconds", 1) > 60:
        parser.error("--poll-seconds must be between 0 and 60.")
    try:
        return int(args.func(args))
    except (ValueError, sqlite3.Error, OSError) as exc:
        print(f"Timer runner error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
