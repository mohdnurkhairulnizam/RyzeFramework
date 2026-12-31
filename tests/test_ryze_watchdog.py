import inspect
import http.client
import json
import math
import os
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from unittest.mock import patch

import watchdog.ryze_watchdog as watchdog_module
from watchdog.ryze_watchdog import (
    COOLDOWN_SECONDS, INCIDENT_URL, MAX_INCIDENT_FILES, MAX_PROBE_BODY_BYTES, MAX_RECORD_BYTES, MAX_RESTARTS,
    MAX_REPLAY_POSTS_PER_RUN, REPLAY_BACKOFF_SECONDS,
    HttpProber, ProbeResult, SingleInstanceLock, Watchdog, load_freellmapi_target, parse_dotenv,
)

ROOT = Path(__file__).resolve().parents[1]


class FakeProber:
    def __init__(self, statuses=None):
        self.statuses = statuses or {}
        self.calls = []

    def get(self, host, port, path, authorization=None):
        self.calls.append((host, port, path, authorization))
        key = (port, path)
        result = self.statuses.get(key, ProbeResult("healthy"))
        if isinstance(result, list):
            return result.pop(0) if len(result) > 1 else (result[0] if result else ProbeResult("healthy"))
        return result


class JsonResponse:
    def __init__(self, body=None, status=200):
        self.status = status
        self.body = json.dumps(body if body is not None else {"ok": True, "accepted": True, "duplicate": False}).encode("utf-8")
        self.read_limits = []

    def read(self, limit=-1):
        self.read_limits.append(limit)
        return self.body[:limit] if limit >= 0 else self.body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass


class WatchdogFixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.install = self.base / "install"
        self.install.mkdir()
        (self.install / "vendor/freellmapi").mkdir(parents=True)
        (self.install / "vendor/freellmapi/runtime-manifest.json").write_text(
            (ROOT / "vendor/freellmapi/runtime-manifest.json").read_text(encoding="utf-8"), encoding="utf-8")
        (self.install / "package.json").write_text('{"version":"1.0.0"}', encoding="utf-8")
        (self.install / "dist").mkdir()
        (self.install / "dist/index.js").write_text("// fixture", encoding="utf-8")
        (self.install / "node_modules/@opencode/cli/bin").mkdir(parents=True)
        (self.install / "node_modules/@opencode/cli/bin/opencode.exe").write_text("fixture", encoding="utf-8")
        self.worker_secret = "b" * 64
        self.opencode_secret = "a" * 64
        (self.install / ".env").write_text(
            "RYZE_OPENCODE_SERVER_PASSWORD=" + self.opencode_secret + "\nRYZE_WORKER_TOKEN=" + self.worker_secret + "\n",
            encoding="utf-8")
        self.local = self.base / "local" / "RyzeFramework"
        self.data = self.local / "watchdog"
        self.incidents = self.data / "incidents"
        self.local.mkdir(parents=True)
        (self.local / "ryze.pid").write_text("101\n")
        (self.local / "opencode.pid").write_text("202\n")
        self.now = [1000.0]
        self.prober = FakeProber()
        self.invoked = []
        self.posted = []
        self.info = {101: ("node.exe", f'node "{self.install / "dist/index.js"}"'), 202: ("opencode.exe", f'"{self.install / "node_modules/@opencode/cli/bin/opencode.exe"}" serve --port 4096')}
        self.wd = self.make_watchdog()

    def make_watchdog(self, *, prober=None, invoke=None, post_incident=None, clock=None,
                      boot_id=None, process_info=None, iso_clock=None, activate=True):
        watchdog = Watchdog(self.install, self.data,
                        prober=prober or self.prober,
                        process_info=process_info or (lambda pid: self.info.get(pid)),
                        invoke=invoke or (lambda service: self.invoked.append(service) or True),
                        post_incident=post_incident or (lambda record: self.posted.append(record) or True),
                        clock=clock or (lambda: self.now[0]),
                        iso_clock=iso_clock or (lambda: "2026-12-06T00:00:00+00:00"),
                        boot_id=boot_id or (lambda: "test-boot"))
        if activate:
            self.wd = watchdog
        return watchdog

    def seed_record(self, index, state="recovered"):
        incident_id = str(uuid.UUID(int=index + 1))
        record = self.wd._new_incident("ryze", "unreachable", None, 101, "2026-12-06T00:00:00Z",
                                       "2026-12-06T00:00:01Z", state, 1, incident_id)
        path = self.incidents / record["diagnostic_ref"]
        watchdog_module._atomic_json(path, record, MAX_RECORD_BYTES)
        os.utime(path, ns=(index + 1, index + 1))
        return record

    def seed_receipts(self, count, receipts=None):
        if receipts is None:
            receipts = []
            for index in range(count):
                record = self.seed_record(index)
                path = self.incidents / record["diagnostic_ref"]
                receipts.append({"incidentId": record["incidentId"], "diagnosticRef": path.name,
                                 "sha256": watchdog_module.hashlib.sha256(path.read_bytes()).hexdigest()})
        return self.wd._persist_receipts(receipts)

    def tearDown(self):
        self.tmp.cleanup()

    def trigger_restart(self, status="healthy"):
        self.wd.failure_counts["ryze"] = 2
        if status == "healthy":
            self.prober.statuses[(3777, "/health")] = [ProbeResult("unreachable"), ProbeResult("healthy")]
        else:
            self.prober.statuses[(3777, "/health")] = ProbeResult("unreachable")
            self.prober.statuses[(3777, "/health")] = ProbeResult(status)
        self.wd.run_once()

    def records(self, pattern="incident-*.json"):
        return [json.loads(path.read_text(encoding="utf-8")) for path in self.incidents.glob(pattern)]


class TestWatchdog(WatchdogFixture):
    def test_manifest_health_path_is_read_from_actual_manifest(self):
        self.assertEqual(load_freellmapi_target(ROOT / "vendor/freellmapi/runtime-manifest.json"),
                         ("127.0.0.1", 31415, "/v1/models"))

    def test_run_once_writes_bounded_secret_free_activity_snapshot(self):
        self.wd.run_once()
        activity = json.loads((self.data / "activity.json").read_text(encoding="utf-8"))
        self.assertEqual(activity["schemaVersion"], 1)
        self.assertGreater(activity["pid"], 0)
        self.assertEqual(activity["activity"], "monitoring")
        self.assertEqual(activity["serviceStatuses"]["ryze"], "healthy")
        self.assertEqual(set(activity), {
            "schemaVersion", "pid", "activity", "currentService", "updatedAt", "lastCheckAt",
            "serviceStatuses", "failureCounts", "restartCounts", "rollbackRequired", "lastRecovery",
        })
        self.assertNotIn(self.worker_secret, json.dumps(activity))

    def test_dotenv_password_is_read_without_being_logged(self):
        env = self.install / ".env"
        env.write_text('RYZE_OPENCODE_SERVER_PASSWORD="' + self.opencode_secret + '"\n', encoding="utf-8")
        self.assertEqual(parse_dotenv(env, "RYZE_OPENCODE_SERVER_PASSWORD"), self.opencode_secret)
        self.wd._probe_set()
        auth = next(call[3] for call in self.prober.calls if call[1] == 4096)
        self.assertTrue(auth.startswith("Basic "))
        self.assertNotIn(self.opencode_secret, auth)

    def test_free_llm_api_auth_required_is_healthy(self):
        def opener(request, timeout):
            raise urllib.error.HTTPError(request.full_url, 401, "auth required", {}, None)
        result = HttpProber(opener=opener).get("127.0.0.1", 31415, "/v1/models")
        self.assertEqual(result, ProbeResult("healthy", 401))

    def test_probes_only_fixed_targets_and_timeout(self):
        seen = []
        def opener(request, timeout):
            seen.append((request.full_url, request.get_method(), timeout))
            return JsonResponse()
        prober = HttpProber(opener=opener)
        self.assertEqual(prober.get("127.0.0.1", 3777, "/health"), ProbeResult("healthy", 200))
        self.assertEqual(seen[0], ("http://127.0.0.1:3777/health", "GET", 3))
        self.assertEqual(prober.get("127.0.0.1", 3777, "/other").status, "blocked")
        self.assertEqual(prober.get("example.com", 3777, "/health").status, "blocked")

    def test_ryze_restart_uses_target_only_helper(self):
        restart = self.install / "scripts/windows/Restart-Ryze-ForWatchdog.ps1"
        restart.parent.mkdir(parents=True, exist_ok=True)
        restart.write_text("# synthetic test helper\n", encoding="utf-8")
        with patch.object(self.wd, "_run_fixed_command", return_value=0) as run_command:
            self.assertTrue(self.wd.invoke_fixed_script("ryze"))
        command, timeout = run_command.call_args.args
        self.assertEqual(command[-1], str(restart))
        self.assertNotIn("Stop-Ryze.ps1", command)
        self.assertEqual(timeout, 300)

    def test_three_consecutive_failures_create_and_post_one_incident(self):
        self.prober.statuses[(3777, "/health")] = [ProbeResult("unreachable")] * 3 + [ProbeResult("healthy")]
        for _ in range(3):
            self.wd.run_once()
        self.assertEqual(self.invoked, ["ryze"])
        records = self.records()
        self.assertEqual(len(records), 1)
        record = records[0]
        self.assertEqual(record["service"], "ryze")
        self.assertEqual(record["state"], "recovered")
        self.assertEqual(record["pid"], 101)
        self.assertEqual(record["attempt"], 1)
        self.assertEqual(record["diagnostic_ref"], "incident-" + record["incidentId"] + ".json")
        self.assertNotIn("logs", record)
        self.assertEqual(self.posted, [record])
        self.assertEqual(list(self.incidents.glob("diagnostic-*.json")), [])

    def test_restart_requires_verified_recorded_pid(self):
        self.info[101] = ("python.exe", "python unrelated.py")
        self.prober.statuses[(3777, "/health")] = [ProbeResult("unreachable")] * 3
        for _ in range(3): self.wd.run_once()
        self.assertEqual(self.invoked, [])
        rec = self.records()[0]
        self.assertEqual(rec["state"], "restart_denied_unverified_pid")

    def test_missing_process_with_recorded_pid_can_use_only_fixed_restart_script(self):
        self.info.pop(101)
        self.assertEqual(self.wd._authorized_pid("ryze"), 0)

    def test_ryze_pid_requires_exact_entrypoint_under_this_installation(self):
        other = self.base / "other" / "dist" / "index.js"
        other.parent.mkdir(parents=True)
        other.write_text("// other", encoding="utf-8")
        for command in (f'node "{other}"', 'node unrelated-dist/index.js',
                        f'node "{self.install / "dist/index.js"}"'):
            with self.subTest(command=command):
                self.info[101] = ("node.exe", command)
                expected = 101 if command.endswith(str(self.install / "dist/index.js") + '"') else None
                self.assertEqual(self.wd._authorized_pid("ryze"), expected)

    def test_freellmapi_pid_requires_exact_managed_server_entrypoint(self):
        pid_file = self.local / "freellmapi-sidecar/freellmapi.pid"
        pid_file.parent.mkdir(parents=True, exist_ok=True)
        pid_file.write_text("303\n")
        entry = self.install / "server/dist/index.js"
        entry.parent.mkdir(parents=True)
        entry.write_text("// installed", encoding="utf-8")
        other = self.base / "other/server/dist/index.js"
        other.parent.mkdir(parents=True)
        other.write_text("// other", encoding="utf-8")
        info = {303: ("node.exe", f'node "{other}"')}
        self.wd = self.make_watchdog(process_info=lambda pid: info.get(pid))
        self.assertIsNone(self.wd._authorized_pid("freellmapi"))
        info[303] = ("node.exe", f'node "{entry}"')
        self.assertEqual(self.wd._authorized_pid("freellmapi"), 303)

    def test_opencode_pid_requires_installed_executable_and_serve_recipe(self):
        exe = self.install / "node_modules/@opencode/cli/bin/opencode.exe"
        self.info[202] = ("opencode.exe", f'"{exe}" serve --port 4096')
        self.assertEqual(self.wd._authorized_pid("opencode"), 202)
        self.info[202] = ("opencode.exe", 'opencode serve --port 4096')
        self.assertIsNone(self.wd._authorized_pid("opencode"))

    def test_cooldown_prevents_second_restart(self):
        self.prober.statuses[(3777, "/health")] = ProbeResult("unreachable")
        for _ in range(3): self.wd.run_once()
        self.wd.failure_counts["ryze"] = 2
        self.wd.run_once()
        self.assertEqual(self.invoked.count("ryze"), 1)
        self.now[0] += COOLDOWN_SECONDS
        self.wd.failure_counts["ryze"] = 2
        self.wd.run_once()
        self.assertEqual(self.invoked.count("ryze"), 2)

    def test_third_failed_restart_records_rollback_required_and_halts(self):
        self.prober.statuses[(3777, "/health")] = [ProbeResult("unreachable")] * 20
        for _ in range(3): self.wd.run_once()
        for _ in range(2):
            self.now[0] += COOLDOWN_SECONDS
            self.wd.failure_counts["ryze"] = 2
            self.wd.run_once()
        self.assertEqual(self.invoked.count("ryze"), 3)
        self.assertTrue(self.wd.rollback_required)
        self.assertEqual(self.records()[-1]["state"], "rollback_required")

    def test_incident_cap_retains_at_most_fifty_records(self):
        # Original fixture wrote 50 empty objects, then expected silent eviction
        # and POST. Empty files are neither replayable nor safe to evict. The
        # revised test exercises the real schema and acknowledged-file trimming.
        for index in range(MAX_INCIDENT_FILES):
            self.seed_record(index)
        self.assertFalse(self.wd._write_incident("ryze", "unreachable", None, None, "start", "end", "restart_failed", 1))
        self.assertEqual(len(list(self.incidents.glob("*.json"))), MAX_INCIDENT_FILES)
        self.assertEqual(self.posted, [])
        self.wd = self.make_watchdog()
        self.seed_receipts(MAX_INCIDENT_FILES)
        self.wd = self.make_watchdog()
        self.trigger_restart()
        self.assertEqual(self.invoked, ["ryze"])
        self.assertLessEqual(len(list(self.incidents.glob("*.json"))), MAX_INCIDENT_FILES)
        self.assertEqual(len(self.posted), 1)
        self.now[0] += COOLDOWN_SECONDS
        self.trigger_restart()
        self.assertLessEqual(len(list(self.incidents.glob("*.json"))), MAX_INCIDENT_FILES)
        self.assertEqual(len(self.posted), 2)

    def test_single_instance_lock_excludes_second_holder(self):
        first, second = SingleInstanceLock(self.base / "lock"), SingleInstanceLock(self.base / "lock")
        self.assertTrue(first.acquire())
        self.assertFalse(second.acquire())
        first.release()
        self.assertTrue(second.acquire())
        second.release()

    def test_incident_contains_only_bounded_fields_and_no_secret_or_payload(self):
        self.wd._write_incident("ryze", "unreachable", None, 101, "start", "end", "restart_failed", 1)
        obj = self.records()[0]
        self.assertEqual(set(obj), {"incidentId", "service", "state", "attempt", "started_at", "finished_at", "probe_status", "http_code", "pid", "installed_revision", "diagnostic_ref"})
        self.assertEqual(obj["installed_revision"], "package-1.0.0")
        self.assertNotIn(self.worker_secret, json.dumps(obj))

    def test_incident_post_uses_fixed_loopback_url_and_bearer_token(self):
        seen = []
        def opener(request, timeout):
            seen.append((request, timeout))
            return JsonResponse()
        incident = {"incidentId": "01234567-89ab-cdef-0123-456789abcdef", "service": "ryze"}
        self.assertTrue(self.wd.post_incident_to_ryze(incident, opener=opener))
        request, timeout = seen[0]
        self.assertEqual(request.full_url, INCIDENT_URL)
        self.assertEqual(timeout, 3)
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(json.loads(request.data), incident)
        headers = {key.lower(): value for key, value in request.header_items()}
        self.assertEqual(headers["authorization"], "Bearer " + self.worker_secret)
        self.assertNotIn(self.worker_secret, json.dumps(incident))


class TestWatchdogDurability(WatchdogFixture):
    def test_default_decision_clock_is_monotonic(self):
        self.assertIs(inspect.signature(Watchdog).parameters["clock"].default, time.monotonic)

    def test_charge_is_fsynced_before_any_invoke_and_survives_crash(self):
        writes = []
        original_write = watchdog_module._atomic_json
        def recorded_write(path, value, limit):
            writes.append(path.name)
            original_write(path, value, limit)
        def crash(service):
            self.assertEqual(self.records("diagnostic-*.json")[0]["state"], "pre_recovery")
            state = json.loads(self.wd.state_file.read_text())
            self.assertEqual(state["services"]["ryze"]["restartTimes"], [self.now[0]])
            self.assertIn("policy-state.json", writes)
            raise SystemExit("synthetic process crash after charged attempt")
        with patch.object(watchdog_module, "_atomic_json", side_effect=recorded_write), \
                self.assertRaises(SystemExit):
            self.make_watchdog(invoke=crash)
            self.trigger_restart()
        self.assertEqual(len(self.records("incident-*.json")), 0)
        self.assertEqual(len(self.records("diagnostic-*.json")), 1)
        fresh = self.make_watchdog()
        self.assertEqual(fresh.restart_times["ryze"], [self.now[0]])
        self.now[0] += COOLDOWN_SECONDS
        self.trigger_restart("restart_failed")
        self.now[0] += COOLDOWN_SECONDS
        self.trigger_restart("restart_failed")
        self.assertEqual(self.invoked, ["ryze", "ryze"])
        self.assertEqual(self.records()[-1]["attempt"], MAX_RESTARTS)
        self.assertTrue(fresh.rollback_required)

    def test_cooldown_and_restart_budget_survive_fresh_watchdog_without_automatic_reset(self):
        self.prober.statuses[(3777, "/health")] = ProbeResult("unreachable")
        self.trigger_restart("restart_failed")
        fresh = self.make_watchdog()
        self.trigger_restart()
        self.assertEqual(self.invoked, ["ryze"])
        self.now[0] += 10_000_000
        self.trigger_restart("restart_failed")
        self.now[0] += COOLDOWN_SECONDS
        self.trigger_restart("restart_failed")
        self.assertEqual(self.invoked, ["ryze", "ryze", "ryze"])
        self.assertTrue(self.wd.rollback_required)
        restarted_again = self.make_watchdog()
        self.assertTrue(self.wd.rollback_required)
        self.trigger_restart()
        self.assertEqual(len(self.invoked), MAX_RESTARTS)

    def test_cross_boot_elapsed_cooldown_is_durable_and_rollback_persists(self):
        wall_origin = time.time()
        window = COOLDOWN_SECONDS + 1
        with patch.object(watchdog_module.time, "time", return_value=wall_origin):
            self.trigger_restart()
            self.now[0] += window
        with patch.object(watchdog_module.time, "time", return_value=wall_origin + window):
            self.make_watchdog(boot_id=lambda: "different-boot")
            self.trigger_restart("restart_failed")
            self.assertEqual(self.invoked, ["ryze", "ryze"])
        with patch.object(watchdog_module.time, "time", return_value=wall_origin + 2 * window):
            self.now[0] += window
            self.make_watchdog(boot_id=lambda: "different-boot")
            self.assertFalse(self.wd.rollback_required)
            self.assertEqual(len(self.wd.restart_times["ryze"]), 2)
            self.trigger_restart()
            self.assertEqual(len(self.invoked), MAX_RESTARTS)

    def test_malformed_state_fails_closed_without_overwriting_or_resetting_charge(self):
        self.wd._persist_policy()
        self.now[0] += 1
        self.trigger_restart()
        valid = self.wd.state_file.read_bytes()
        original = json.loads(valid)
        malformed = [
            b"{broken", b'{"schemaVersion":NaN}', b"[]",
            json.dumps({**original, "schemaVersion": 2}).encode(),
            json.dumps({**original, "monotonicAnchor": float("nan")}).encode(),
            json.dumps({**original, "bootId": "../../secret"}).encode(),
            json.dumps({**original, "services": {}}).encode(),
            json.dumps({**original, "services": {**original["services"], "ryze": {
                **original["services"]["ryze"], "restartTimes": [1, 2, 3, 4],
            }}}).encode(),
            json.dumps({**original, "services": {**original["services"], "ryze": {
                **original["services"]["ryze"], "lastRestart": None,
            }}}).encode(),
        ]
        for invalid in malformed:
            with self.subTest(state=invalid):
                self.wd.state_file.write_bytes(invalid)
                fresh = self.make_watchdog()
                self.assertIsNotNone(fresh._policy_error)
                self.trigger_restart()
                self.assertEqual(self.invoked, ["ryze"])
                self.assertEqual(self.wd.state_file.read_bytes(), invalid)
                activity = json.loads((self.data / "activity.json").read_text())
                self.assertTrue(activity["rollbackRequired"])
        self.wd.state_file.write_bytes(valid)
        restarted = self.make_watchdog(boot_id=lambda: "../unknown")
        self.trigger_restart()
        self.assertEqual(len(self.invoked), 1)
        self.assertEqual(self.wd.state_file.read_bytes(), valid)
        self.assertIsNotNone(restarted._policy_error)

    def test_failed_policy_persistence_prevents_invoke(self):
        original_write = watchdog_module._atomic_json
        def fail_policy(path, value, limit):
            if path.name == "policy-state.json":
                raise OSError("synthetic storage failure")
            original_write(path, value, limit)
        with patch.object(watchdog_module, "_atomic_json", side_effect=fail_policy):
            self.trigger_restart()
        self.assertEqual(self.invoked, [])
        self.assertFalse(self.wd.state_file.exists())
        self.assertEqual(list(self.incidents.glob("*.json")), [])
        self.assertEqual(self.wd._policy_error, "policy_persistence_unavailable")

    def test_unknown_timing_fails_closed_before_charge_or_invoke(self):
        fresh = self.make_watchdog(clock=lambda: float("nan"))
        self.trigger_restart()
        self.assertEqual(self.invoked, [])
        self.assertFalse(self.wd.state_file.exists())
        self.assertIsNotNone(fresh._policy_error)

    def test_prediagnostic_is_persisted_before_invoke_and_failure_prevents_invoke(self):
        observed = []
        def observe(service):
            diagnostic = self.records("diagnostic-*.json")
            self.assertEqual(len(diagnostic), 1)
            self.assertEqual(diagnostic[0]["state"], "pre_recovery")
            self.assertEqual(set(diagnostic[0]), watchdog_module.INCIDENT_FIELDS)
            self.assertEqual(diagnostic[0]["attempt"], 1)
            observed.extend(diagnostic)
            self.invoked.append(service)
            return True
        wd = self.make_watchdog(invoke=observe)
        self.wd = wd
        self.trigger_restart()
        self.assertEqual(len(self.invoked), 1)
        incident_id = observed[0]["incidentId"]
        self.assertEqual(self.records()[0]["incidentId"], incident_id)
        self.assertEqual(list(self.incidents.glob("diagnostic-*.json")), [])
        fresh = self.make_watchdog()
        self.now[0] += COOLDOWN_SECONDS
        original_write = watchdog_module._atomic_json
        def fail_diagnostic(path, value, limit):
            if path.parent == self.incidents:
                raise OSError("synthetic diagnostic failure")
            original_write(path, value, limit)
        with patch.object(watchdog_module, "_atomic_json", side_effect=fail_diagnostic):
            self.trigger_restart()
        self.assertEqual(len(self.invoked), 1)
        self.assertEqual(len(fresh.restart_times["ryze"]), 2)
        self.assertEqual(fresh._policy_error, "diagnostic_persistence_unavailable")
        self.assertEqual(len(self.records()), 1)

    def test_outage_post_is_retained_and_replayed_after_ryze_returns(self):
        self.trigger_restart("restart_failed")
        self.assertEqual(self.invoked, ["ryze"])
        self.assertEqual(self.posted, [])
        self.assertEqual(len(self.records()), 1)
        self.prober.statuses[(3777, "/health")] = ProbeResult("healthy")
        self.wd.run_once()
        self.wd.run_once()
        fresh = self.make_watchdog()
        self.wd.run_once()
        self.assertEqual(len(self.posted), 1)
        self.assertEqual(len(self.records()), 1)
        self.assertEqual(len(self.wd._receipts), 1)
        self.assertFalse(self.records()[0]["state"] == "pre_recovery")

    def test_failed_post_retries_same_incident_without_new_database_or_notification_identity(self):
        accepted = set()
        def post(record):
            accepted.add(record["incidentId"])
            self.posted.append(record)
            return len(self.posted) > 1
        wd = self.make_watchdog(post_incident=post)
        self.wd = wd
        self.trigger_restart()
        wd.run_once()
        self.assertEqual(len(self.posted), 1)
        self.now[0] += REPLAY_BACKOFF_SECONDS
        wd.run_once()
        self.assertEqual(len(self.posted), 2)
        self.assertEqual(self.posted[0]["incidentId"], self.posted[1]["incidentId"])
        self.assertEqual(len(accepted), 1)
        self.assertEqual(len(self.records()), 1)
        self.assertEqual(len(wd._receipts), 1)

    def test_crash_after_remote_acceptance_before_receipt_replays_stable_id(self):
        accepted = set()
        def crash_after_accept(record):
            accepted.add(record["incidentId"])
            raise SystemExit("synthetic crash after API acceptance")
        with self.assertRaises(SystemExit):
            self.make_watchdog(post_incident=crash_after_accept)
            self.trigger_restart()
        self.assertFalse(self.wd.receipt_file.exists())
        self.assertEqual(len(self.records()), 1)
        def replay(record):
            accepted.add(record["incidentId"])
            self.posted.append(record)
            return True
        fresh = self.make_watchdog(post_incident=replay)
        fresh.run_once()
        fresh.run_once()
        self.assertEqual(len(self.posted), 1)
        self.assertEqual(len(accepted), 1)
        self.assertEqual(len(fresh._receipts), 1)

    def test_malformed_receipts_fail_closed_and_never_auto_reset_policy(self):
        self.trigger_restart("restart_failed")
        self.prober.statuses[(3777, "/health")] = ProbeResult("healthy")
        self.wd.run_once()
        self.assertEqual(len(self.posted), 1)
        state_before = self.wd.state_file.read_bytes()
        self.wd.receipt_file.write_text('{"receipts":NaN}', encoding="utf-8")
        fresh = self.make_watchdog()
        self.assertIsNotNone(fresh._receipt_error)
        self.now[0] += COOLDOWN_SECONDS
        self.trigger_restart()
        self.assertEqual(len(self.invoked), 1)
        self.assertEqual(len(self.posted), 1)
        self.assertEqual(fresh.state_file.read_bytes(), state_before)

    def test_http_redirects_and_post_redirects_fail_closed_without_following(self):
        calls = []
        def redirect(request, timeout):
            calls.append(request.full_url)
            raise urllib.error.HTTPError(request.full_url, 302, "redirect blocked", {"Location": "https://example.com"}, None)
        prober = HttpProber(opener=redirect)
        self.assertEqual(prober.get("127.0.0.1", 3777, "/health"), ProbeResult("http_error", 302))
        self.assertFalse(self.wd.post_incident_to_ryze({"incidentId": "test"}, opener=redirect))
        self.assertEqual(len(calls), 2)
        handler = watchdog_module._NoRedirectHandler()
        request = urllib.request.Request(INCIDENT_URL, method="POST", data=b"{}")
        self.assertIsNone(handler.redirect_request(request, None, 302, "Found", {"Location": "https://example.com"}, "https://example.com"))
        self.assertTrue(any(isinstance(item, watchdog_module._NoRedirectHandler) for item in HttpProber().opener.__self__.handlers))

    def test_diagnostic_cap_and_no_secret_fields_with_many_outstanding_incidents(self):
        self.wd = self.make_watchdog(post_incident=lambda record: False)
        for index in range(25):
            self.seed_record(index)
            diagnostic = self.wd._new_incident("ryze", "unreachable", None, 101, "start", "end", "pre_recovery", 1, str(uuid.UUID(int=100 + index)))
            watchdog_module._atomic_json(self.incidents / ("diagnostic-" + diagnostic["incidentId"] + ".json"), diagnostic, MAX_RECORD_BYTES)
        self.trigger_restart()
        self.assertEqual(self.invoked, [])
        self.assertEqual(self.posted, [])
        files = list(self.incidents.glob("*.json"))
        self.assertEqual(len(files), MAX_INCIDENT_FILES)
        self.assertEqual(len(list(self.incidents.glob("diagnostic-*.json"))), 25)
        self.assertIsNotNone(self.wd._receipt_error)
        for path in files:
            raw = path.read_text()
            self.assertLessEqual(path.stat().st_size, MAX_RECORD_BYTES)
            self.assertNotIn(self.worker_secret, raw)
            self.assertNotIn(self.opencode_secret, raw)
            self.assertNotIn("https://", raw)
            record = json.loads(raw)
            self.assertLessEqual(set(record), watchdog_module.INCIDENT_FIELDS)

    def test_redacted_status_timestamp_revision_and_no_secret_in_all_persisted_state(self):
        (self.install / "package.json").write_text(json.dumps({"version": "Bearer " + self.worker_secret}), encoding="utf-8")
        self.wd = self.make_watchdog(iso_clock=lambda: self.worker_secret)
        self.wd._write_incident("ryze", self.worker_secret, 999, -1, self.worker_secret,
                                self.worker_secret, "restart_failed", 1)
        for path in self.data.rglob("*.json"):
            raw = path.read_text()
            self.assertNotIn(self.worker_secret, raw)
            self.assertNotIn(self.opencode_secret, raw)
            self.assertLessEqual(path.stat().st_size, MAX_RECORD_BYTES if path.parent == self.incidents else 65536)
        record = self.records()[0]
        self.assertEqual(record["probe_status"], "blocked")
        self.assertIsNone(record["http_code"])
        self.assertIsNone(record["pid"])
        self.assertEqual(record["installed_revision"], "unknown")
        self.assertRegex(record["started_at"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$")

    def test_final_incident_write_failure_prevents_post_and_retains_diagnostic(self):
        original_write = watchdog_module._atomic_json
        def fail_final(path, value, limit):
            if path.parent == self.incidents and path.name.startswith("incident-"):
                raise OSError("synthetic final incident storage failure")
            original_write(path, value, limit)
        with patch.object(watchdog_module, "_atomic_json", side_effect=fail_final):
            self.trigger_restart()
        self.assertEqual(len(self.invoked), 1)
        self.assertEqual(self.posted, [])
        self.assertEqual(len(self.records("diagnostic-*.json")), 1)
        self.assertEqual(self.wd._policy_error, "incident_persistence_unavailable")


class TestWatchdogHardening(WatchdogFixture):
    def test_ryze_health_requires_exact_ok_true_and_reads_only_4097_bytes(self):
        bodies = [b'{"ok":false}', b'{"ok":1}', b"{}", b"[]", b"{broken", b"x" * (MAX_PROBE_BODY_BYTES + 1)]
        for body in bodies:
            with self.subTest(body=body[:20]):
                response = JsonResponse()
                response.body = body
                result = HttpProber(opener=lambda request, timeout: response).get("127.0.0.1", 3777, "/health")
                self.assertEqual(result, ProbeResult("http_error", 200))
                self.assertEqual(response.read_limits, [MAX_PROBE_BODY_BYTES + 1])
        self.assertEqual(HttpProber().get("127.0.0.1", 3777, "/health"), ProbeResult("blocked"))
        self.assertEqual(HttpProber(opener=lambda request, timeout: (_ for _ in ()).throw(OSError("synthetic offline"))).get(
            "127.0.0.1", 3777, "/health"), ProbeResult("unreachable"))

    def test_http_chunk_failure_is_bounded_and_redacted(self):
        def broken(request, timeout):
            raise http.client.IncompleteRead(b"private payload", 100)
        self.assertEqual(HttpProber(opener=broken).get("127.0.0.1", 3777, "/health"), ProbeResult("unreachable"))
        self.assertFalse(self.wd.post_incident_to_ryze({"incidentId": "synthetic"}, opener=broken))

    def test_default_opener_disables_proxies_and_redirects(self):
        handlers = HttpProber().opener.__self__.handlers
        self.assertTrue(any(isinstance(handler, watchdog_module._NoRedirectHandler) for handler in handlers))
        self.assertTrue(any(isinstance(handler, urllib.request.ProxyHandler) and handler.proxies == {} for handler in handlers))

    def test_api_intake_requires_accepted_true_and_bounds_response_body(self):
        for body in ({"accepted": False}, {}, {"accepted": 1}, {"accepted": True, "duplicate": "false"}, []):
            with self.subTest(body=body):
                response = JsonResponse(body)
                self.assertFalse(self.wd.post_incident_to_ryze({"incidentId": "synthetic"}, opener=lambda request, timeout: response))
                self.assertEqual(response.read_limits, [MAX_PROBE_BODY_BYTES + 1])
        response = JsonResponse()
        response.body = b"x" * (MAX_PROBE_BODY_BYTES + 1)
        self.assertFalse(self.wd.post_incident_to_ryze({"incidentId": "synthetic"}, opener=lambda request, timeout: response))
        self.assertTrue(self.wd.post_incident_to_ryze(
            {"incidentId": "synthetic"}, opener=lambda request, timeout: JsonResponse({"accepted": True, "duplicate": True, "notified": False})))

    def test_recovery_is_not_success_for_http_200_without_confirmed_health(self):
        ryze_calls = [0]
        def opener(request, timeout):
            if request.full_url.endswith("/health"):
                ryze_calls[0] += 1
                return JsonResponse({}, status=503 if ryze_calls[0] == 1 else 200)
            return JsonResponse({})
        self.make_watchdog(prober=HttpProber(opener=opener))
        self.trigger_restart()
        self.assertEqual(self.invoked, ["ryze"])
        self.assertEqual(self.records()[0]["state"], "restart_failed")
        self.assertEqual(self.records()[0]["http_code"], 200)
        self.assertEqual(self.posted, [])
        self.assertEqual(self.wd._receipts, [])

    def test_exact_source_marker_never_invents_full40_from_package_version(self):
        revision = "A" * 40
        marker = self.install / "ryze-source-revision.txt"
        for raw, expected in ((revision.encode(), revision.lower()), ((revision + "\n").encode(), revision.lower())):
            with self.subTest(raw=raw):
                marker.write_bytes(raw)
                self.assertEqual(self.wd._installed_revision(), expected)
        for raw in (revision.encode() + b"\n\n", revision.encode() + b"ignored\n", revision.encode() + b"x", revision.encode() + b" " * 10):
            with self.subTest(raw=raw):
                marker.write_bytes(raw)
                self.assertEqual(self.wd._installed_revision(), "unknown")
        marker.write_text("f" * 40 + "\n" + "x" * 65536, encoding="ascii")
        self.assertEqual(self.wd._installed_revision(), "unknown")
        marker.unlink()
        (self.install / "package.json").write_text(json.dumps({"version": "f" * 30}), encoding="utf-8")
        self.assertEqual(self.wd._installed_revision(), "package-" + "f" * 30)

    def test_timestamps_use_offsets_and_cannot_claim_recovery_before_it_started(self):
        record = self.wd._new_incident("ryze", "unreachable", None, 101,
            "2026-12-06T18:00:00+05:30", "2026-12-06T12:00:01+00:00", "restart_failed", 1,
            "01234567-89ab-cdef-0123-456789abcdef")
        self.assertEqual(record["started_at"], "2026-12-06T12:30:00+00:00")
        self.assertEqual(record["finished_at"], "2026-12-06T12:30:00+00:00")
        record["started_at"] = "not-an-iso-time"
        record["finished_at"] = "2026-12-06T00:00:00"
        self.assertFalse(self.wd._valid_incident(record, self.incidents / record["diagnostic_ref"]))
        for timestamp in ("2026-12-06T00:00:00", "2026-02-30T00:00:00Z", self.worker_secret, "2026-12-06T00:00:00+99:99"):
            with self.subTest(timestamp=timestamp):
                safe = watchdog_module._safe_timestamp(timestamp)
                self.assertIsNotNone(watchdog_module._timestamp(safe))
                self.assertNotIn(self.worker_secret, safe)

    def test_unknown_process_query_denies_restart_and_keeps_charged_attempt(self):
        def unavailable(pid):
            raise OSError("synthetic CIM query failure")
        self.make_watchdog(process_info=unavailable)
        self.trigger_restart()
        self.assertEqual(self.invoked, [])
        self.assertEqual(self.wd.restart_times["ryze"], [self.now[0]])
        self.assertEqual(list(self.incidents.glob("*.json")), [])
        state = self.wd.state_file.read_bytes()
        fresh = self.make_watchdog()
        self.now[0] += COOLDOWN_SECONDS
        self.trigger_restart()
        self.assertEqual(self.invoked, [])
        self.assertEqual(fresh.state_file.read_bytes(), state)

    def test_crash_during_each_restart_stays_uncertain_with_no_automatic_incident_replay(self):
        def crash(service):
            self.invoked.append(service)
            self.assertEqual(len(self.records("diagnostic-*.json")), len(self.invoked))
            raise SystemExit("synthetic crash during recovery")
        for index in range(MAX_RESTARTS):
            with self.subTest(attempt=index + 1), self.assertRaises(SystemExit):
                self.make_watchdog(invoke=crash)
                self.trigger_restart("restart_failed")
            self.assertEqual(self.posted, [])
            self.assertEqual(len(self.records()), 0)
            self.assertEqual(len(self.records("diagnostic-*.json")), index + 1)
            self.assertEqual(len(self.wd.restart_times["ryze"]), index + 1)
            self.now[0] += COOLDOWN_SECONDS
        self.make_watchdog()
        self.trigger_restart("restart_failed")
        self.assertEqual(len(self.invoked), MAX_RESTARTS)
        self.assertTrue(self.wd.rollback_required)
        self.assertEqual(len(self.records("diagnostic-*.json")), MAX_RESTARTS)
        self.assertEqual(len(self.records()), 1)
        self.assertEqual(self.records()[0]["state"], "rollback_required")
        self.assertEqual(len(self.posted), 1)
        self.now[0] += COOLDOWN_SECONDS * 100
        self.trigger_restart()
        self.assertEqual(len(self.invoked), MAX_RESTARTS)
        self.assertEqual(len(self.posted), 1)

    def test_offline_outbox_retry_is_bounded_within_and_across_process_restarts(self):
        for index in range(MAX_INCIDENT_FILES):
            self.seed_record(index)
        snapshot = {path.name: path.read_bytes() for path in self.incidents.glob("*.json")}
        self.make_watchdog(post_incident=lambda record: self.posted.append(dict(record)) or False)
        self.wd.run_once()
        self.assertEqual(len(self.posted), MAX_REPLAY_POSTS_PER_RUN)
        self.wd.run_once()
        self.assertEqual(len(self.posted), MAX_REPLAY_POSTS_PER_RUN)
        fresh = self.make_watchdog(post_incident=lambda record: self.posted.append(dict(record)) or False)
        fresh.run_once()
        self.assertEqual(len(self.posted), 2 * MAX_REPLAY_POSTS_PER_RUN)
        self.now[0] += REPLAY_BACKOFF_SECONDS
        fresh.run_once()
        self.assertEqual(len(self.posted), 3 * MAX_REPLAY_POSTS_PER_RUN)
        self.assertEqual(snapshot, {path.name: path.read_bytes() for path in self.incidents.glob("*.json")})
        self.assertEqual(fresh._receipts, [])

    def test_successful_outbox_replay_is_bounded_and_preserves_exact_identity(self):
        records = [self.seed_record(index) for index in range(2 * MAX_REPLAY_POSTS_PER_RUN + 2)]
        snapshot = {path.name: path.read_bytes() for path in self.incidents.glob("*.json")}
        for index in range(3):
            self.make_watchdog(post_incident=lambda record: self.posted.append(dict(record)) or True)
            self.wd.run_once()
            self.assertEqual(len(self.posted), min((index + 1) * MAX_REPLAY_POSTS_PER_RUN, len(records)))
        self.assertEqual(self.posted, records)
        self.assertEqual(len({record["incidentId"] for record in self.posted}), len(records))
        self.assertEqual(snapshot, {path.name: path.read_bytes() for path in self.incidents.glob("*.json")})
        self.make_watchdog()
        self.wd.run_once()
        self.assertEqual(len(self.posted), len(records))
        self.assertEqual(len(self.wd._receipts), len(records))

    def test_remote_acceptance_without_durable_receipt_replays_same_immutable_id_only(self):
        record = self.seed_record(0)
        original = (self.incidents / record["diagnostic_ref"]).read_bytes()
        with patch.object(self.wd, "_persist_receipts", return_value=False):
            self.wd.run_once()
        self.assertFalse(self.wd.receipt_file.exists())
        self.make_watchdog()
        self.wd.run_once()
        self.wd.run_once()
        self.assertEqual(self.posted, [record, record])
        self.assertEqual(len(self.wd._receipts), 1)
        self.assertEqual(self.wd._receipts[0]["sha256"], watchdog_module.hashlib.sha256(original).hexdigest())
        self.assertEqual((self.incidents / record["diagnostic_ref"]).read_bytes(), original)

    def test_changed_acknowledged_file_opens_storage_circuit_without_repair_or_replay(self):
        record = self.seed_record(0)
        path = self.incidents / record["diagnostic_ref"]
        self.seed_receipts(0, [{"incidentId": record["incidentId"], "diagnosticRef": path.name,
                               "sha256": watchdog_module.hashlib.sha256(path.read_bytes()).hexdigest()}])
        record["service"] = "opencode"
        watchdog_module._atomic_json(path, record, MAX_RECORD_BYTES)
        changed = path.read_bytes()
        self.make_watchdog()
        self.wd.run_once()
        self.assertEqual(self.posted, [])
        self.assertEqual(self.wd._receipt_error, "changed_acknowledged_incident")
        self.assertEqual(path.read_bytes(), changed)
        self.assertEqual(len(self.wd._receipts), 1)

    def test_atomic_json_rejects_oversized_nonfinite_and_invalid_incident_outputs(self):
        target = self.base / "bounded.json"
        with self.assertRaises(ValueError):
            watchdog_module._atomic_json(target, {"bad": float("nan")}, MAX_STATE_BYTES)
        with self.assertRaises(ValueError):
            watchdog_module._atomic_json(target, {"payload": "x" * (MAX_RECORD_BYTES + 1)}, MAX_RECORD_BYTES)
        self.assertFalse(target.exists())
        target.write_bytes(b"x" * (MAX_RECORD_BYTES + 1))
        with self.assertRaises(ValueError):
            watchdog_module._read_json_bounded(target, MAX_RECORD_BYTES)
        self.assertFalse(self.wd._write_incident("ryze", "unreachable", None, 101, "start", "end", "not-a-state", 1))
        self.assertFalse(self.wd._write_incident("ryze", "unreachable", None, 101, "start", "end", "restart_failed", 1,
                                                 incident_id="../../private"))
        self.assertEqual(list(self.incidents.glob("*.json")), [])

    def test_invalid_retained_record_never_evicts_diagnostics_or_retries_indefinitely(self):
        diagnostic = self.seed_record(0, state="pre_recovery")
        self.wd = self.make_watchdog()
        invalid = self.wd._new_incident("ryze", "unreachable", None, 101, "start", "end", "restart_failed", 1,
                                        "01234567-89ab-cdef-0123-456789abcdef")
        invalid["installed_revision"] = "private " + self.worker_secret
        path = self.incidents / invalid["diagnostic_ref"]
        watchdog_module._atomic_json(path, invalid, MAX_RECORD_BYTES)
        before = path.read_bytes()
        for _ in range(4):
            self.wd.run_once()
        self.assertEqual(self.posted, [])
        self.assertEqual(self.wd._receipt_error, "invalid_retained_incident")
        self.assertEqual(path.read_bytes(), before)
        self.assertTrue((self.incidents / ("diagnostic-" + diagnostic["incidentId"] + ".json")).exists())


if __name__ == "__main__":
    unittest.main()
