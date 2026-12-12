import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from watchdog.ryze_watchdog import (
    COOLDOWN_SECONDS, INCIDENT_URL, MAX_INCIDENT_FILES, HttpProber, ProbeResult, SingleInstanceLock,
    Watchdog, load_freellmapi_target, parse_dotenv,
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


class TestWatchdog(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.install = self.base / "install"
        self.install.mkdir()
        (self.install / "vendor/freellmapi").mkdir(parents=True)
        (self.install / "vendor/freellmapi/runtime-manifest.json").write_text(
            (ROOT / "vendor/freellmapi/runtime-manifest.json").read_text(encoding="utf-8"), encoding="utf-8")
        (self.install / "package.json").write_text('{"version":"1.0.0"}', encoding="utf-8")
        (self.install / ".env").write_text("RYZE_OPENCODE_SERVER_PASSWORD=" + "a" * 64 + "\nRYZE_WORKER_TOKEN=" + "b" * 64 + "\n", encoding="utf-8")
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
        self.info = {101: ("node.exe", 'node dist/index.js'), 202: ("opencode.exe", "opencode serve --port 4096")}
        self.wd = Watchdog(self.install, self.data, prober=self.prober,
                            process_info=lambda pid: self.info.get(pid),
                            invoke=lambda service: self.invoked.append(service) or True,
                            post_incident=lambda record: self.posted.append(record) or True,
                            clock=lambda: self.now[0], iso_clock=lambda: "2026-12-06T00:00:00+00:00")

    def tearDown(self):
        self.tmp.cleanup()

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
        self.assertEqual(activity["serviceStatuses"]["browser_bridge"], "not_owner_enabled")
        self.assertEqual(set(activity), {
            "schemaVersion", "pid", "activity", "currentService", "updatedAt", "lastCheckAt",
            "serviceStatuses", "failureCounts", "restartCounts", "rollbackRequired", "lastRecovery",
        })
        self.assertNotIn("b" * 64, json.dumps(activity))

    def test_dotenv_password_is_read_without_being_logged(self):
        env = self.install / ".env"
        env.write_text('RYZE_OPENCODE_SERVER_PASSWORD="' + "a" * 64 + '"\n', encoding="utf-8")
        self.assertEqual(parse_dotenv(env, "RYZE_OPENCODE_SERVER_PASSWORD"), "a" * 64)
        self.wd._probe_set()
        auth = next(call[3] for call in self.prober.calls if call[1] == 4096)
        self.assertTrue(auth.startswith("Basic "))
        self.assertNotIn("a" * 64, auth)

    def test_browser_bridge_uses_persisted_owner_enabled_preference(self):
        self.wd._probe_set()
        self.assertFalse(any(port == 8000 for _, port, _, _ in self.prober.calls))
        (self.local / "service-start-preferences.json").write_text(json.dumps({
            "schemaVersion": 1, "telegramWorker": True, "browserBridge": True,
            "updatedAt": "2026-12-06T00:00:00Z",
        }), encoding="utf-8")
        self.wd._probe_set()
        self.assertTrue(any(port == 8000 for _, port, _, _ in self.prober.calls))
        (self.local / "service-start-preferences.json").write_text('{"schemaVersion": 1, "browserBridge": false}', encoding="utf-8")
        self.prober.calls.clear()
        self.wd._probe_set()
        self.assertFalse(any(port == 8000 for _, port, _, _ in self.prober.calls))

    def test_free_llm_api_auth_required_is_healthy(self):
        import urllib.error
        def opener(request, timeout):
            raise urllib.error.HTTPError(request.full_url, 401, "auth required", {}, None)
        result = HttpProber(opener=opener).get("127.0.0.1", 31415, "/v1/models")
        self.assertEqual(result, ProbeResult("healthy", 401))

    def test_probes_only_fixed_targets_and_timeout(self):
        seen = []
        def opener(request, timeout):
            seen.append((request.full_url, request.get_method(), timeout))
            class Response:
                status = 200
                def __enter__(self): return self
                def __exit__(self, *args): pass
            return Response()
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
        records = list(self.incidents.glob("incident-*.json"))
        self.assertEqual(len(records), 1)
        record = json.loads(records[0].read_text())
        self.assertEqual(record["service"], "ryze")
        self.assertEqual(record["state"], "recovered")
        self.assertEqual(record["pid"], 101)
        self.assertEqual(record["attempt"], 1)
        self.assertEqual(record["diagnostic_ref"], records[0].name)
        self.assertNotIn("logs", record)
        self.assertEqual(self.posted, [record])

    def test_browser_bridge_restart_waits_for_health_confirmation(self):
        (self.local / "service-start-preferences.json").write_text(json.dumps({
            "schemaVersion": 1, "telegramWorker": False, "browserBridge": True,
        }), encoding="utf-8")
        pid_path = self.local / "browser-bridge" / "browser_bridge.pid"
        pid_path.parent.mkdir()
        pid_path.write_text("303")
        self.info[303] = ("python.exe", "python -m uvicorn browser_bridge:app --port 8000")
        self.prober.statuses[(8000, "/health")] = [ProbeResult("unreachable")] * 4 + [ProbeResult("healthy")]
        self.wd.wait = lambda _seconds: None
        for _ in range(3): self.wd.run_once()
        self.assertEqual(self.invoked, ["browser_bridge"])
        record = json.loads(next(self.incidents.glob("incident-*.json")).read_text())
        self.assertEqual(record["service"], "browser_bridge")
        self.assertEqual(record["state"], "recovered")

    def test_restart_requires_verified_recorded_pid(self):
        self.info[101] = ("python.exe", "python unrelated.py")
        self.prober.statuses[(3777, "/health")] = [ProbeResult("unreachable")] * 3
        for _ in range(3): self.wd.run_once()
        self.assertEqual(self.invoked, [])
        rec = json.loads(next(self.incidents.glob("incident-*.json")).read_text())
        self.assertEqual(rec["state"], "restart_denied_unverified_pid")

    def test_missing_process_with_recorded_pid_can_use_only_fixed_restart_script(self):
        self.info.pop(101)
        self.assertEqual(self.wd._authorized_pid("ryze"), 0)

    def test_cooldown_prevents_second_restart(self):
        self.prober.statuses[(3777, "/health")] = [ProbeResult("unreachable")] * 20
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
        self.now[0] += COOLDOWN_SECONDS
        self.wd.failure_counts["ryze"] = 2
        self.wd.run_once()
        self.now[0] += COOLDOWN_SECONDS
        self.wd.failure_counts["ryze"] = 2
        self.wd.run_once()
        self.assertEqual(self.invoked.count("ryze"), 3)
        self.assertTrue(self.wd.rollback_required)
        records = [json.loads(path.read_text()) for path in self.incidents.glob("incident-*.json")]
        self.assertEqual(records[-1]["state"], "rollback_required")

    def test_incident_cap_retains_at_most_fifty_records(self):
        self.incidents.mkdir(parents=True)
        for i in range(MAX_INCIDENT_FILES): (self.incidents / f"incident-{i:03}.json").write_text("{}")
        self.wd._write_incident("ryze", "unreachable", None, None, "start", "end", "restart_failed", 1)
        self.assertEqual(len(list(self.incidents.glob("incident-*.json"))), MAX_INCIDENT_FILES)
        self.assertEqual(len(self.posted), 1)

    def test_single_instance_lock_excludes_second_holder(self):
        first, second = SingleInstanceLock(self.base / "lock"), SingleInstanceLock(self.base / "lock")
        self.assertTrue(first.acquire())
        self.assertFalse(second.acquire())
        first.release()
        self.assertTrue(second.acquire())
        second.release()

    def test_incident_contains_only_bounded_fields_and_no_secret_or_payload(self):
        self.wd._write_incident("ryze", "unreachable", None, 101, "start", "end", "restart_failed", 1)
        obj = json.loads(next(self.incidents.glob("incident-*.json")).read_text())
        self.assertEqual(set(obj), {"incidentId", "service", "state", "attempt", "started_at", "finished_at", "probe_status", "http_code", "pid", "installed_revision", "diagnostic_ref"})
        self.assertEqual(obj["installed_revision"], "package-1.0.0")
        self.assertNotIn("b" * 64, json.dumps(obj))

    def test_incident_post_uses_fixed_loopback_url_and_bearer_token(self):
        class Response:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *args): pass
        with patch("watchdog.ryze_watchdog.urllib.request.urlopen", return_value=Response()) as opener:
            incident = {"incidentId": "01234567-89ab-cdef-0123-456789abcdef", "service": "ryze"}
            self.assertTrue(self.wd.post_incident_to_ryze(incident))
        request = opener.call_args.args[0]
        self.assertEqual(request.full_url, INCIDENT_URL)
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(json.loads(request.data), incident)
        headers = {key.lower(): value for key, value in request.header_items()}
        self.assertEqual(headers["authorization"], "Bearer " + "b" * 64)
        self.assertNotIn("b" * 64, json.dumps(incident))


if __name__ == "__main__":
    unittest.main()
