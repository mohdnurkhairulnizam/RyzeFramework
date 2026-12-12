#!/usr/bin/env python3
"""Bounded, standalone Ryze process watchdog. Python 3.12; standard library only."""
from __future__ import annotations

import argparse
import base64
import ctypes
import datetime as dt
import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

INTERVAL_SECONDS = 30
PROBE_TIMEOUT_SECONDS = 3
FAILURES_TO_RESTART = 3
MAX_RESTARTS = 3
COOLDOWN_SECONDS = 300
MAX_INCIDENT_FILES = 50
INCIDENT_URL = "http://127.0.0.1:3777/api/watchdog/v1/incidents"
MANIFEST_RELATIVE = Path("vendor/freellmapi/runtime-manifest.json")
SERVICE_PATHS = {
    "ryze": ("127.0.0.1", 3777, "/health"),
    "opencode": ("127.0.0.1", 4096, "/api/info"),
}
PID_FILES = {"ryze": "ryze.pid", "opencode": "opencode.pid"}


def utc_now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def parse_dotenv(path: Path, name: str) -> str:
    """Read one exact key without exposing it in exceptions or diagnostics."""
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return ""
    value = ""
    for line in lines:
        if line.startswith(name + "="):
            value = line[len(name) + 1:].strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        value = value[1:-1]
    return value


def load_freellmapi_target(manifest_path: Path) -> tuple[str, int, str]:
    """Use only the manifest path and fixed loopback host/port."""
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    health_path = data.get("healthPath")
    if (not isinstance(health_path, str) or not health_path.startswith("/") or
            "?" in health_path or "#" in health_path or "\\" in health_path):
        raise ValueError("invalid FreeLLMAPI health path")
    if data.get("defaultHost") != "127.0.0.1" or data.get("defaultPort") != 31415:
        raise ValueError("unexpected FreeLLMAPI loopback target")
    return "127.0.0.1", 31415, health_path


@dataclass(frozen=True)
class ProbeResult:
    status: str
    http_code: int | None = None


class HttpProber:
    """HTTP is restricted to the four exact loopback GET targets."""
    ALLOWED = {(3777, "/health"), (4096, "/api/info"), (31415, "/v1/models"), (8000, "/health")}

    def __init__(self, timeout: float = PROBE_TIMEOUT_SECONDS, opener=urllib.request.urlopen):
        self.timeout, self.opener = timeout, opener

    def get(self, host: str, port: int, path: str, authorization: str | None = None) -> ProbeResult:
        if host != "127.0.0.1" or (port, path) not in self.ALLOWED:
            return ProbeResult("blocked")
        headers = {"Accept": "application/json"}
        if authorization:
            headers["Authorization"] = authorization
        request = urllib.request.Request(f"http://{host}:{port}{path}", headers=headers, method="GET")
        try:
            with self.opener(request, timeout=self.timeout) as response:
                code = int(response.status)
                return ProbeResult("healthy" if 200 <= code < 300 else "http_error", code)
        except urllib.error.HTTPError as exc:
            # The bundled gateway intentionally requires auth for /v1/models;
            # 401/403 proves its fixed local HTTP service is alive.
            code = int(exc.code)
            return ProbeResult("healthy" if port == 31415 and code in (401, 403) else "http_error", code)
        except (OSError, TimeoutError, urllib.error.URLError):
            return ProbeResult("unreachable")


class SingleInstanceLock:
    """Non-blocking OS file lock, held for the lifetime of the process."""
    def __init__(self, path: Path):
        self.path, self.handle = path, None

    def acquire(self) -> bool:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.handle = self.path.open("a+b")
        try:
            if os.name == "nt":
                import msvcrt
                self.handle.seek(0)
                if self.path.stat().st_size == 0:
                    self.handle.write(b"0"); self.handle.flush()
                self.handle.seek(0)
                msvcrt.locking(self.handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except (OSError, BlockingIOError):
            self.handle.close(); self.handle = None
            return False

    def release(self) -> None:
        if self.handle:
            try:
                if os.name == "nt":
                    import msvcrt
                    self.handle.seek(0); msvcrt.locking(self.handle.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(self.handle.fileno(), fcntl.LOCK_UN)
            finally:
                self.handle.close(); self.handle = None


class Watchdog:
    def __init__(self, install_dir: Path, data_dir: Path, *, prober=None,
                 process_info: Callable[[int], tuple[str, str] | None] | None = None,
                 invoke: Callable[[str], bool] | None = None,
                 post_incident: Callable[[dict], bool] | None = None,
                 clock: Callable[[], float] = time.time,
                 iso_clock: Callable[[], str] = utc_now,
                 wait: Callable[[float], None] = time.sleep):
        self.install_dir, self.data_dir = install_dir, data_dir
        self.incident_dir = data_dir / "incidents"
        self.activity_file = data_dir / "activity.json"
        self.prober = prober or HttpProber()
        self.process_info = process_info or windows_process_info
        self.invoke = invoke or self.invoke_fixed_script
        self.post_incident = post_incident or self.post_incident_to_ryze
        self.clock, self.iso_clock = clock, iso_clock
        self.wait = wait
        self.failure_counts = {key: 0 for key in ("ryze", "opencode", "freellmapi", "browser_bridge")}
        self.restart_times: dict[str, list[float]] = {key: [] for key in self.failure_counts}
        self.last_restart: dict[str, float] = {}
        self.rollback_required = False
        self.activity = "starting"
        self.current_service: str | None = None
        self.last_probe_results: dict[str, ProbeResult] = {}
        self.last_check_at: str | None = None
        self.last_recovery: dict | None = None
        self.manifest_target = load_freellmapi_target(install_dir / MANIFEST_RELATIVE)

    def _preference_enabled(self, service: str) -> bool:
        if service != "browser_bridge":
            return False
        try:
            value = json.loads((self.data_dir.parent / "service-start-preferences.json").read_text(encoding="utf-8"))
            if value.get("schemaVersion") != 1:
                return False
            return value.get("browserBridge") is True
        except (OSError, ValueError, AttributeError):
            return False

    def _run_fixed_command(self, command: list[str], timeout: int) -> int:
        try:
            process = subprocess.Popen(command, cwd=str(self.install_dir), stdin=subprocess.DEVNULL,
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, shell=False)
            deadline = time.monotonic() + timeout
            while process.poll() is None:
                self._write_activity()
                if time.monotonic() >= deadline:
                    process.kill()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        pass
                    return 124
                time.sleep(5)
            return int(process.returncode or 0)
        except (OSError, subprocess.SubprocessError):
            return 1

    def invoke_fixed_script(self, service: str) -> bool:
        start = self.install_dir / "scripts/windows/Start-Ryze.ps1"
        stop = self.install_dir / "scripts/windows/Stop-Ryze.ps1"
        bridge = self.install_dir / "scripts/windows/Start-BrowserBridge.ps1"
        try:
            if service == "ryze":
                restart = self.install_dir / "scripts/windows/Restart-Ryze-ForWatchdog.ps1"
                if not restart.is_file():
                    return False
                return self._run_fixed_command(
                    ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(restart)], 300
                ) == 0
            if service == "browser_bridge":
                if not bridge.is_file():
                    return False
                flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
                subprocess.Popen(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(bridge)],
                                 cwd=str(self.install_dir), stdin=subprocess.DEVNULL,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                 shell=False, creationflags=flags)
                return True
            if service not in {"ryze", "opencode", "freellmapi"} or not start.is_file() or not stop.is_file():
                return False
            stop_result = self._run_fixed_command(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(stop), "-WatchdogRestart"], 60)
            if stop_result != 0:
                return False
            start_result = self._run_fixed_command(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(start), "-WatchdogRestart"], 240)
            return start_result == 0
        except (OSError, subprocess.SubprocessError):
            return False

    def post_incident_to_ryze(self, incident: dict) -> bool:
        token = parse_dotenv(self.install_dir / ".env", "RYZE_WORKER_TOKEN")
        if not token or len(token) > 512 or any(ch in token for ch in "\r\n"):
            return False
        request = urllib.request.Request(INCIDENT_URL,
            data=json.dumps(incident, separators=(",", ":")).encode("utf-8"),
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json", "Accept": "application/json"},
            method="POST")
        try:
            with urllib.request.urlopen(request, timeout=PROBE_TIMEOUT_SECONDS) as response:
                return 200 <= int(response.status) < 300
        except (OSError, TimeoutError, urllib.error.URLError):
            return False

    def _probe_set(self) -> dict[str, ProbeResult]:
        results = {}
        for service, (host, port, path) in SERVICE_PATHS.items():
            auth = None
            if service == "opencode":
                secret = parse_dotenv(self.install_dir / ".env", "RYZE_OPENCODE_SERVER_PASSWORD")
                if re.fullmatch(r"[a-f0-9]{64}", secret):
                    auth = "Basic " + base64.b64encode(("opencode:" + secret).encode("ascii")).decode("ascii")
                else:
                    results[service] = ProbeResult("credential_unavailable")
                    continue
            results[service] = self.prober.get(host, port, path, auth)
        results["freellmapi"] = self.prober.get(*self.manifest_target)
        if self._preference_enabled("browser_bridge"):
            results["browser_bridge"] = self.prober.get("127.0.0.1", 8000, "/health")
        else:
            results["browser_bridge"] = ProbeResult("not_owner_enabled")
        return results

    def _pid_path(self, service: str) -> Path:
        if service in PID_FILES:
            return self.data_dir.parent / PID_FILES[service]
        if service == "browser_bridge":
            return self.data_dir.parent / "browser-bridge" / "browser_bridge.pid"
        return self.data_dir.parent / "freellmapi-sidecar" / "freellmapi.pid"

    def _authorized_pid(self, service: str) -> int | None:
        """Return live verified PID, 0 for a valid stale record, None if unverified."""
        try:
            raw = self._pid_path(service).read_text(encoding="ascii").strip()
            if not re.fullmatch(r"[1-9][0-9]{0,8}", raw):
                return None
            pid = int(raw)
            info = self.process_info(pid)
            if not info:
                return 0  # Safe to invoke a fixed starter: there is no process to signal.
            name, command = info
            name, command = name.lower(), command.lower()
            if service == "ryze":
                ok = name in {"node", "node.exe"} and re.search(r"dist[\\/]index\.js(?:\s|\"|$)", command)
            elif service in {"freellmapi", "opencode"}:
                ok = name in {"node", "node.exe"} and re.search(r"server[\\/]dist[\\/]index\.js", command) if service == "freellmapi" else name in {"opencode", "opencode.exe"} and re.search(r"\bserve\b", command)
            else:
                ok = name in {"python", "python.exe", "pythonw", "pythonw.exe"} and "uvicorn" in command and "browser_bridge:app" in command and "--port 8000" in command
            return pid if ok else None
        except (OSError, ValueError):
            return None

    def _trim_incidents(self) -> None:
        files = sorted(self.incident_dir.glob("incident-*.json"), key=lambda item: item.stat().st_mtime_ns)
        while len(files) >= MAX_INCIDENT_FILES:
            files.pop(0).unlink(missing_ok=True)

    def _write_activity(self) -> None:
        """Atomically publish bounded, secret-free state for the local dashboard."""
        activity = {
            "schemaVersion": 1,
            "pid": os.getpid(),
            "activity": self.activity,
            "currentService": self.current_service,
            "updatedAt": self.iso_clock(),
            "lastCheckAt": self.last_check_at,
            "serviceStatuses": {key: value.status for key, value in self.last_probe_results.items()},
            "failureCounts": dict(self.failure_counts),
            "restartCounts": {key: min(len(value), MAX_RESTARTS) for key, value in self.restart_times.items()},
            "rollbackRequired": self.rollback_required,
            "lastRecovery": self.last_recovery,
        }
        temp = self.activity_file.with_suffix(".tmp")
        try:
            self.data_dir.mkdir(parents=True, exist_ok=True)
            temp.write_text(json.dumps(activity, separators=(",", ":"), ensure_ascii=True) + "\n", encoding="utf-8")
            os.replace(temp, self.activity_file)
        except OSError:
            temp.unlink(missing_ok=True)

    def _write_incident(self, service: str, status: str, code: int | None, pid: int | None,
                        started_at: str, finished_at: str, state: str, attempt: int) -> bool:
        self.incident_dir.mkdir(parents=True, exist_ok=True)
        self._trim_incidents()
        incident_id = str(uuid.uuid4())
        filename = self.incident_dir / f"incident-{self.clock_ns()}-{uuid.uuid4().hex[:8]}.json"
        diagnostic_ref = filename.name
        incident = {
            "incidentId": incident_id, "service": service, "state": state, "attempt": attempt,
            "started_at": started_at, "finished_at": finished_at, "probe_status": status,
            "http_code": code, "pid": pid, "installed_revision": self._installed_revision(),
            "diagnostic_ref": diagnostic_ref,
        }
        temp = filename.with_suffix(".tmp")
        try:
            temp.write_text(json.dumps(incident, separators=(",", ":"), ensure_ascii=True) + "\n", encoding="utf-8")
            os.replace(temp, filename)
        except OSError:
            temp.unlink(missing_ok=True)
            return False
        self.last_recovery = {"service": service, "state": state, "attempt": attempt, "finishedAt": finished_at}
        self._write_activity()
        self.post_incident(incident)
        return True

    @staticmethod
    def clock_ns() -> int:
        return time.time_ns()

    def _installed_revision(self) -> str:
        try:
            value = (self.install_dir / "ryze-source-revision.txt").read_text(encoding="ascii").strip()
            if re.fullmatch(r"[0-9a-fA-F]{40}", value):
                return value.lower()
        except OSError:
            pass
        try:
            package = json.loads((self.install_dir / "package.json").read_text(encoding="utf-8"))
            version = package.get("version")
            return f"package-{version}"[:40] if isinstance(version, str) and re.fullmatch(r"[0-9A-Za-z.+_-]{1,32}", version) else "unknown"
        except (OSError, ValueError, AttributeError):
            return "unknown"

    def _attempt_restart(self, service: str, result: ProbeResult) -> None:
        if service == "browser_bridge" and result.status == "not_owner_enabled":
            return
        now = self.clock()
        if self.rollback_required:
            return
        if service in self.last_restart and now - self.last_restart[service] < COOLDOWN_SECONDS:
            return
        attempt = len(self.restart_times[service]) + 1
        if attempt > MAX_RESTARTS:
            self.rollback_required = True
            self.activity = "rollback_required"
            self._write_incident(service, result.status, result.http_code, None, self.iso_clock(), self.iso_clock(), "rollback_required", MAX_RESTARTS)
            return
        self.activity = "restarting"
        self.current_service = service
        self._write_activity()
        recorded_pid = self._authorized_pid(service)
        if recorded_pid is None:
            self._write_incident(service, result.status, result.http_code, None, self.iso_clock(), self.iso_clock(), "restart_denied_unverified_pid", attempt)
            self.last_restart[service] = now
            self.failure_counts[service] = 0
            return
        pid = recorded_pid or None
        started = self.iso_clock()
        invoked = self.invoke(service)
        self.restart_times[service].append(now)
        self.last_restart[service] = now
        self.failure_counts[service] = 0
        recovery = ProbeResult("restart_failed")
        if invoked:
            recovery = self._probe_set().get(service, ProbeResult("unreachable"))
            self.last_probe_results[service] = recovery
            self.last_check_at = self.iso_clock()
            if service == "browser_bridge":
                for _ in range(35):
                    if recovery.status == "healthy":
                        break
                    self.wait(1)
                    recovery = self._probe_set().get(service, ProbeResult("unreachable"))
                    self.last_probe_results[service] = recovery
                    self.last_check_at = self.iso_clock()
        if recovery.status == "not_owner_enabled":
            recovery = ProbeResult("restart_failed")
        state = "recovered" if recovery.status == "healthy" else "restart_failed"
        if attempt == MAX_RESTARTS and state == "restart_failed":
            state = "rollback_required"
            self.rollback_required = True
        self._write_incident(service, recovery.status, recovery.http_code, pid, started, self.iso_clock(), state, attempt)

    def run_once(self) -> dict[str, ProbeResult]:
        self.activity = "checking"
        self.current_service = None
        self._write_activity()
        results = self._probe_set()
        self.last_probe_results = results
        self.last_check_at = self.iso_clock()
        for service, result in results.items():
            if result.status == "not_owner_enabled":
                self.failure_counts[service] = 0
                continue
            if result.status == "healthy":
                self.failure_counts[service] = 0
            else:
                self.failure_counts[service] += 1
                if self.failure_counts[service] >= FAILURES_TO_RESTART:
                    self._attempt_restart(service, result)
        self.activity = "rollback_required" if self.rollback_required else "monitoring"
        self.current_service = None
        self._write_activity()
        return results

    def run_forever(self, stop: Callable[[], bool] = lambda: False) -> None:
        self.activity = "starting"
        self._write_activity()
        while not stop() and not self.rollback_required:
            start = self.clock()
            self.run_once()
            deadline = self.clock() + max(0.0, INTERVAL_SECONDS - (self.clock() - start))
            next_heartbeat = time.monotonic() + 5
            while not stop() and self.clock() < deadline:
                time.sleep(min(0.25, max(0.0, deadline - self.clock())))
                if time.monotonic() >= next_heartbeat:
                    self._write_activity()
                    next_heartbeat = time.monotonic() + 5
        if self.rollback_required:
            self.activity = "rollback_required"
        self._write_activity()


def windows_process_info(pid: int) -> tuple[str, str] | None:
    """Read CIM name and command line only; never signal or terminate a process."""
    if os.name != "nt":
        return None
    script = f"$p=Get-CimInstance Win32_Process -Filter 'ProcessId = {int(pid)}' -ErrorAction SilentlyContinue; if ($p) {{ [Console]::WriteLine($p.Name); [Console]::WriteLine($p.CommandLine) }}"
    try:
        result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
                                capture_output=True, text=True, timeout=5, check=False, shell=False)
        lines = result.stdout.splitlines()
        return (lines[0], lines[1]) if result.returncode == 0 and len(lines) >= 2 else None
    except (OSError, subprocess.SubprocessError):
        return None


def default_paths(install_dir: Path) -> tuple[Path, Path]:
    local = os.environ.get("LOCALAPPDATA") or str(Path.home())
    root = Path(local) / "RyzeFramework"
    return root, root / "watchdog"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--install-dir", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--data-dir", type=Path)
    args = parser.parse_args(argv)
    data_dir = args.data_dir or default_paths(args.install_dir)[1]
    lock = SingleInstanceLock(data_dir / "watchdog.lock")
    if not lock.acquire():
        return 2
    try:
        watchdog = Watchdog(args.install_dir.resolve(), data_dir)
        watchdog.run_forever()
        return 3 if watchdog.rollback_required else 0
    finally:
        lock.release()


if __name__ == "__main__":
    raise SystemExit(main())
