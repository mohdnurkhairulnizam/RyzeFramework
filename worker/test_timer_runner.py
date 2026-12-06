from __future__ import annotations

import datetime as dt
import json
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

    def test_same_private_chat_is_required_and_prompt_is_bounded(self):
        with self.assertRaisesRegex(ValueError, "same private chat"):
            self.store.schedule(worker_id="primary", chat_id="123", sender_id="456", prompt="x", due_at=1010, now=1000)
        with self.assertRaises(ValueError):
            self.schedule(prompt="x" * 5001)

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
            def post(path, payload, with_auth=True):
                headers = {"Content-Type": "application/json"}
                if with_auth:
                    headers["Authorization"] = f"Bearer {token}"
                request = urllib.request.Request(base + "/" + path, data=json.dumps(payload).encode(), headers=headers, method="POST")
                return urllib.request.urlopen(request, timeout=2)

            with self.assertRaises(urllib.error.HTTPError) as unauthorized:
                post("schedule", {"workerId": "primary", "chatId": "123456", "senderId": "123456", "after": "10s", "prompt": "secret prompt"}, False)
            self.assertEqual(unauthorized.exception.code, 401)
            with post("schedule", {"workerId": "primary", "chatId": "123456", "senderId": "123456", "after": "10s", "prompt": "secret prompt", "timerSubadminId": 7, "timerSubadminVersion": 4}) as response:
                scheduled = json.loads(response.read())
            timer_id = scheduled["timerId"]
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
        self.assertEqual(row["state"], "accepted")
        self.assertEqual(captured["chatId"], captured["senderId"])
        self.assertTrue(captured["isPrivate"])

        opener = Mock(return_value=FakeResponse())
        self.assertEqual(submit_due(self.store.db.execute("SELECT * FROM timers WHERE timer_id=?", (timer_id,)).fetchone(), "local-test-token", opener=opener), ("accepted", None))
        request = opener.call_args.args[0]
        self.assertEqual(request.full_url, API_BASE + INBOUND_PATH)
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(json.loads(request.data)["isPrivate"], True)
        self.assertEqual(request.get_header("Authorization"), "Bearer local-test-token")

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
