from __future__ import annotations

import datetime as dt
import json
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import Mock

from ryze_timer_runner import (
    API_BASE, INBOUND_PATH, TimerStore, build_payload, dispatch_once,
    create_timer_api_server, parse_delay, parse_local_clock, submit_due,
)


class FakeResponse:
    def __init__(self, status=202, body=b'{"accepted":true,"replyQueued":true}'):
        self.status = status
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return None

    def read(self, limit=-1):
        return self.body[:limit]


class TimerRunnerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / "timers.sqlite3"
        self.store = TimerStore(self.db_path)

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def schedule(self, due_at=1010, now=1000, prompt="Times up! Reveal the answer"):
        return self.store.schedule(worker_id="primary", chat_id="123456", sender_id="123456",
                                   prompt=prompt, due_at=due_at, now=now)

    def test_delay_parser_accepts_bounded_units(self):
        self.assertEqual(parse_delay("10s"), 10)
        self.assertEqual(parse_delay("5 minutes"), 300)
        self.assertEqual(parse_delay("1h"), 3600)
        self.assertEqual(parse_delay("1d"), 86400)
        for invalid in ("0s", "31d", "tomorrow", "10s; rm -rf"):
            with self.subTest(value=invalid), self.assertRaises(ValueError):
                parse_delay(invalid)

    def test_local_clock_accepts_am_pm_and_24_hour_forms(self):
        now = dt.datetime(2026, 12, 7, 4, 0).timestamp()
        for value in ("5am", "05:00", "5:00 am"):
            due = dt.datetime.fromtimestamp(parse_local_clock(value, now))
            self.assertEqual((due.hour, due.minute), (5, 0))
            self.assertEqual(due.date(), dt.datetime.fromtimestamp(now).date())
        evening = dt.datetime.fromtimestamp(parse_local_clock("5:30pm", now))
        self.assertEqual((evening.hour, evening.minute), (17, 30))

    def test_passed_local_time_rolls_to_next_day(self):
        now = dt.datetime(2026, 12, 7, 6, 0).timestamp()
        due = dt.datetime.fromtimestamp(parse_local_clock("5am", now))
        self.assertEqual(due.date(), (dt.datetime.fromtimestamp(now) + dt.timedelta(days=1)).date())
        self.assertEqual((due.hour, due.minute), (5, 0))

    def test_tomorrow_clock_accepts_dot_separator_without_rolling_a_second_day(self):
        now = dt.datetime(2026, 12, 7, 4, 0).timestamp()
        due = dt.datetime.fromtimestamp(parse_local_clock("tomorrow 5.30am", now))
        self.assertEqual(due.date(), (dt.datetime.fromtimestamp(now) + dt.timedelta(days=1)).date())
        self.assertEqual((due.hour, due.minute), (5, 30))

    def test_legacy_database_migration_preserves_existing_private_timer(self):
        legacy_path = Path(self.tmp.name) / "legacy.sqlite3"
        legacy = sqlite3.connect(legacy_path)
        legacy.execute("""CREATE TABLE timers (
            timer_id TEXT PRIMARY KEY, worker_id TEXT NOT NULL, chat_id TEXT NOT NULL,
            sender_id TEXT NOT NULL, subadmin_id INTEGER, subadmin_version INTEGER,
            message_id TEXT NOT NULL UNIQUE, prompt TEXT NOT NULL, due_at REAL NOT NULL,
            expires_at REAL NOT NULL, state TEXT NOT NULL CHECK (state IN ('scheduled','sending','accepted','failed','expired','cancelled')),
            attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, created_at REAL NOT NULL, updated_at REAL NOT NULL
        )""")
        legacy.execute("INSERT INTO timers VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
            "0123456789abcdef", "primary", "123456", "123456", None, None,
            "1712345678900", "Legacy follow-up", 1010, 86410, "scheduled", 0, None, 1000, 1000,
        ))
        legacy.commit()
        legacy.close()

        migrated = TimerStore(legacy_path)
        try:
            private_rows = migrated.list_for_target("123456", "123456")
            group_rows = migrated.list_for_target("-100123456789", "123456", is_group=True)
            self.assertEqual([row["timer_id"] for row in private_rows], ["0123456789abcdef"])
            self.assertEqual(group_rows, [])
            self.assertEqual(migrated.db.execute("SELECT is_group FROM timers WHERE timer_id=?", ("0123456789abcdef",)).fetchone()[0], 0)
            self.assertEqual(migrated.db.execute("SELECT sender_username FROM timers WHERE timer_id=?", ("0123456789abcdef",)).fetchone()[0], "")
        finally:
            migrated.close()

    def test_same_private_chat_is_required_and_prompt_is_bounded(self):
        with self.assertRaisesRegex(ValueError, "same private chat"):
            self.store.schedule(worker_id="primary", chat_id="123", sender_id="456", prompt="x", due_at=1010, now=1000)
        with self.assertRaisesRegex(ValueError, "negative Telegram group chat ID"):
            self.store.schedule(worker_id="primary", chat_id="123", sender_id="456", prompt="x", due_at=1010, now=1000, is_group=True)
        group_timer_id = self.store.schedule(worker_id="primary", chat_id="-100123456789", sender_id="456",
                                             prompt="Group follow-up", due_at=1010, now=1000, is_group=True)
        group_row = self.store.db.execute("SELECT * FROM timers WHERE timer_id=?", (group_timer_id,)).fetchone()
        self.assertEqual(build_payload(group_row)["chatId"], "-100123456789")
        self.assertEqual(build_payload(group_row)["senderId"], "456")
        self.assertTrue(build_payload(group_row)["isGroup"])
        self.assertFalse(build_payload(group_row)["isPrivate"])
        with self.assertRaises(ValueError):
            self.schedule(prompt="x" * 5001)

    def test_sender_username_is_normalized_persisted_and_forwarded(self):
        timer_id = self.store.schedule(worker_id="primary", chat_id="123456", sender_id="123456",
                                       prompt="Check the report", due_at=1010, now=1000,
                                       sender_username="@OWNER")
        row = self.store.db.execute("SELECT * FROM timers WHERE timer_id=?", (timer_id,)).fetchone()
        self.assertEqual(row["sender_username"], "owner")
        self.assertEqual(build_payload(row)["senderUsername"], "owner")
        with self.assertRaisesRegex(ValueError, "username is invalid"):
            self.store.schedule(worker_id="primary", chat_id="123456", sender_id="123456",
                                prompt="Check the report", due_at=1010, now=1000,
                                sender_username="not a telegram username")

    def test_timer_is_durable_and_retry_reuses_deduplication_message_id(self):
        timer_id = self.schedule()
        first = self.store.claim_due(1011)
        self.assertEqual(first["timer_id"], timer_id)
        self.assertEqual(first["state"], "scheduled")
        first_id = first["message_id"]
        self.assertEqual(build_payload(first)["isPrivate"], True)
        self.assertEqual(build_payload(first)["messageId"], first_id)
        self.store.finish(timer_id, accepted=False, retry_at=1020, error="temporary")
        row = self.store.db.execute("SELECT * FROM timers WHERE timer_id=?", (timer_id,)).fetchone()
        self.assertEqual(row["state"], "scheduled")
        self.assertEqual(row["due_at"], 1020)
        self.assertEqual(row["message_id"], first_id)
        self.assertNotIn("prompt", self.store.list_timers()[0].keys())
        second = self.store.claim_due(1020)
        self.assertEqual(second["message_id"], first_id)

    def test_interrupted_delivery_is_rescheduled_using_same_message_id(self):
        timer_id = self.schedule()
        first = self.store.claim_due(1011)
        first_id = first["message_id"]
        self.store.recover_interrupted()
        row = self.store.db.execute("SELECT * FROM timers WHERE timer_id=?", (timer_id,)).fetchone()
        self.assertEqual(row["state"], "scheduled")
        self.assertEqual(row["message_id"], first_id)

    def test_subadmin_generation_is_carried_to_timer_delivery(self):
        timer_id = self.store.schedule(worker_id="primary", chat_id="123456", sender_id="123456",
                                       prompt="Follow up", due_at=1010, now=1000,
                                       subadmin_id=7, subadmin_version=4)
        row = self.store.db.execute("SELECT * FROM timers WHERE timer_id=?", (timer_id,)).fetchone()
        payload = build_payload(row)
        self.assertEqual(payload["source"], "timer")
        self.assertEqual(payload["timerId"], timer_id)
        self.assertEqual(payload["timerSubadminId"], 7)
        self.assertEqual(payload["timerSubadminVersion"], 4)
        with self.assertRaisesRegex(ValueError, "membership ID and version"):
            self.store.schedule(worker_id="primary", chat_id="123456", sender_id="123456",
                                prompt="Follow up", due_at=1010, now=1000, subadmin_id=7)

    def test_local_timer_api_requires_bearer_and_scopes_list_and_cancel_to_sender_and_membership_generation(self):
        token = "local-api-test-token"
        api = create_timer_api_server(self.db_path, token, port=0)
        thread = threading.Thread(target=api.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{api.server_address[1]}/api/timers/v1"
        try:
            with urllib.request.urlopen(base + "/health", timeout=2) as response:
                health = json.loads(response.read())
            self.assertEqual(health, {"service": "ryze_timer_runner", "status": "healthy"})

            def post(path, payload, with_auth=True):
                headers = {"Content-Type": "application/json"}
                if with_auth:
                    headers["Authorization"] = f"Bearer {token}"
                request = urllib.request.Request(base + "/" + path, data=json.dumps(payload).encode(), headers=headers, method="POST")
                return urllib.request.urlopen(request, timeout=2)

            with self.assertRaises(urllib.error.HTTPError) as unauthorized:
                post("schedule", {"workerId": "primary", "chatId": "123456", "senderId": "123456", "after": "10s", "prompt": "secret prompt"}, False)
            self.assertEqual(unauthorized.exception.code, 401)
            with post("schedule", {"workerId": "primary", "chatId": "123456", "senderId": "123456", "senderUsername": "OWNER", "after": "10s", "prompt": "secret prompt", "timerId": "timer_test_approval", "taskId": "task_test_approval", "idempotencyKey": "timer:test:approval", "timerSubadminId": 7, "timerSubadminVersion": 4}) as response:
                scheduled = json.loads(response.read())
            timer_id = scheduled["timerId"]
            scheduled_row = self.store.db.execute("SELECT * FROM timers WHERE timer_id=?", (timer_id,)).fetchone()
            self.assertEqual(scheduled_row["sender_username"], "owner")
            self.assertEqual(build_payload(scheduled_row)["senderUsername"], "owner")
            with post("list", {"chatId": "123456", "senderId": "123456"}) as response:
                listed = json.loads(response.read())
            self.assertEqual(listed["timers"], [])
            generation = {"timerSubadminId": 7, "timerSubadminVersion": 4}
            with post("list", {"chatId": "123456", "senderId": "123456", **generation}) as response:
                listed = json.loads(response.read())
            self.assertEqual(listed["timers"][0]["timerId"], timer_id)
            with self.assertRaises(urllib.error.HTTPError) as foreign:
                post("cancel", {"chatId": "654321", "senderId": "654321", "timerId": timer_id})
            self.assertEqual(foreign.exception.code, 404)
            with self.assertRaises(urllib.error.HTTPError) as stale_generation:
                post("cancel", {"chatId": "123456", "senderId": "123456", "timerId": timer_id, "timerSubadminId": 7, "timerSubadminVersion": 5})
            self.assertEqual(stale_generation.exception.code, 404)
            with post("cancel", {"chatId": "123456", "senderId": "123456", "timerId": timer_id, **generation}) as response:
                self.assertTrue(json.loads(response.read())["cancelled"])
        finally:
            api.shutdown()
            api.server_close()
            thread.join(timeout=2)

    def test_dispatch_marks_success_and_uses_exact_local_worker_api(self):
        timer_id = self.schedule()
        captured = {}

        def fake_submit(row, token):
            captured.update(build_payload(row))
            self.assertEqual(token, "local-test-token")
            return "accepted", None

        self.assertTrue(dispatch_once(self.store, "local-test-token", now=1011, submit=fake_submit))
        row = self.store.db.execute("SELECT * FROM timers WHERE timer_id=?", (timer_id,)).fetchone()
        self.assertEqual(row["state"], "delivery_pending")
        with self.assertRaisesRegex(ValueError, "content hash"):
            self.store.acknowledge_delivery(timer_id, task_id="wrong-task", idempotency_key="wrong-idempotency", telegram_message_id="123456789", content_hash="bad")
        row_before_ack = self.store.db.execute("SELECT task_id,idempotency_key FROM timers WHERE timer_id=?", (timer_id,)).fetchone()
        self.store.acknowledge_delivery(timer_id, task_id=row_before_ack["task_id"], idempotency_key=row_before_ack["idempotency_key"], telegram_message_id="123456789", content_hash="a" * 64)
        row = self.store.db.execute("SELECT state FROM timers WHERE timer_id=?", (timer_id,)).fetchone()
        self.assertEqual(row["state"], "accepted")
        with self.assertRaisesRegex(ValueError, "not awaiting"):
            self.store.acknowledge_delivery(timer_id, task_id=row_before_ack["task_id"], idempotency_key=row_before_ack["idempotency_key"], telegram_message_id="123456790", content_hash="b" * 64)
        self.assertEqual(captured["chatId"], captured["senderId"])
        self.assertTrue(captured["isPrivate"])

        opener = Mock(return_value=FakeResponse())
        self.assertEqual(submit_due(self.store.db.execute("SELECT * FROM timers WHERE timer_id=?", (timer_id,)).fetchone(), "local-test-token", opener=opener), ("accepted", None))
        request = opener.call_args.args[0]
        self.assertEqual(request.full_url, API_BASE + INBOUND_PATH)
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(json.loads(request.data)["isPrivate"], True)
        self.assertEqual(request.get_header("Authorization"), "Bearer local-test-token")

    def test_invalid_timer_api_requests_never_open_or_leak_the_database(self):
        """Invalid 400 paths must not open the timer DB (Windows file locks make leaks fail cleanup)."""
        import ryze_timer_runner
        token = "local-api-test-token"
        api = create_timer_api_server(self.db_path, token, port=0)
        thread = threading.Thread(target=api.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{api.server_address[1]}/api/timers/v1"
        opened = []
        real_store = ryze_timer_runner.TimerStore

        def counting_store(*args, **kwargs):
            opened.append(args)
            return real_store(*args, **kwargs)

        ryze_timer_runner.TimerStore = counting_store
        try:
            def post(path, payload):
                request = urllib.request.Request(
                    base + "/" + path, data=json.dumps(payload).encode(),
                    headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"}, method="POST",
                )
                return urllib.request.urlopen(request, timeout=2)

            for path, payload in [
                ("schedule", {"workerId": "primary", "chatId": "123456", "senderId": "123456", "isGroup": True, "after": "10s", "prompt": "No group ID", "timerId": "t1", "taskId": "k1", "idempotencyKey": "i1"}),
                ("schedule", {"workerId": "primary", "chatId": "123456", "senderId": "123456", "isGroup": "yes", "after": "10s", "prompt": "x", "timerId": "t2", "taskId": "k2", "idempotencyKey": "i2"}),
                ("schedule", {"workerId": "primary", "chatId": "123456", "senderId": "123456", "senderUsername": "not a username", "after": "10s", "prompt": "x", "timerId": "timer_invalid_user", "taskId": "task_invalid_user", "idempotencyKey": "timer:invalid:user"}),
                ("list", {"chatId": "not-a-chat", "senderId": "123456"}),
                ("cancel", {"chatId": "123456", "senderId": "123456"}),
            ]:
                with self.assertRaises(urllib.error.HTTPError) as rejected:
                    post(path, payload)
                self.assertEqual(rejected.exception.code, 400)
        finally:
            api.shutdown()
            api.server_close()
            thread.join(timeout=2)
            ryze_timer_runner.TimerStore = real_store
        self.assertEqual(opened, [])

    def test_group_timer_api_is_scoped_to_originating_sender_and_group(self):
        token = "local-api-test-token"
        api = create_timer_api_server(self.db_path, token, port=0)
        thread = threading.Thread(target=api.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{api.server_address[1]}/api/timers/v1"
        try:
            def post(path, payload):
                request = urllib.request.Request(
                    base + "/" + path, data=json.dumps(payload).encode(),
                    headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"}, method="POST",
                )
                return urllib.request.urlopen(request, timeout=2)

            with post("schedule", {
                "workerId": "primary", "chatId": "-100123456789", "senderId": "123456",
                "isGroup": True, "after": "10s", "prompt": "Group follow-up",
                "timerId": "timer_test_group", "taskId": "task_test_group", "idempotencyKey": "timer:test:group",
            }) as response:
                timer_id = json.loads(response.read())["timerId"]
            row = self.store.db.execute("SELECT * FROM timers WHERE timer_id=?", (timer_id,)).fetchone()
            self.assertTrue(build_payload(row)["isGroup"])
            with post("list", {"chatId": "-100123456789", "senderId": "123456", "isGroup": True}) as response:
                self.assertEqual(json.loads(response.read())["timers"][0]["timerId"], timer_id)
            with post("list", {"chatId": "-100123456789", "senderId": "654321", "isGroup": True}) as response:
                self.assertEqual(json.loads(response.read())["timers"], [])
            with self.assertRaises(urllib.error.HTTPError) as foreign_cancel:
                post("cancel", {"chatId": "-100123456789", "senderId": "654321", "isGroup": True, "timerId": timer_id})
            self.assertEqual(foreign_cancel.exception.code, 404)
            with post("cancel", {"chatId": "-100123456789", "senderId": "123456", "isGroup": True, "timerId": timer_id}) as response:
                self.assertTrue(json.loads(response.read())["cancelled"])
            with self.assertRaises(urllib.error.HTTPError) as invalid_group:
                post("schedule", {"workerId": "primary", "chatId": "123456", "senderId": "123456", "isGroup": True, "after": "10s", "prompt": "No group ID"})
            self.assertEqual(invalid_group.exception.code, 400)
        finally:
            api.shutdown()
            api.server_close()
            thread.join(timeout=2)

    def test_local_api_unavailable_is_retryable_without_exposing_prompt_or_token(self):
        timer_id = self.schedule()
        row = self.store.claim_due(1011)
        opener = Mock(side_effect=urllib.error.URLError("private detail"))
        result = submit_due(row, "local-test-token", opener=opener)
        self.assertEqual(result, ("retry", "Ryze localhost endpoint is unavailable"))
        self.assertNotIn("private detail", result[1])
        self.assertNotIn("local-test-token", result[1])
        self.store.finish(timer_id, accepted=False, retry_at=1012, error=result[1])
        saved = self.store.db.execute("SELECT state,last_error FROM timers WHERE timer_id=?", (timer_id,)).fetchone()
        self.assertEqual(saved["state"], "scheduled")
        self.assertEqual(saved["last_error"], "Ryze localhost endpoint is unavailable")


if __name__ == "__main__":
    unittest.main()
