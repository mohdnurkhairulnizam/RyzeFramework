#!/usr/bin/env python3
"""Bounded, standalone Ryze process watchdog. Python 3.12; standard library only."""
from __future__ import annotations

import argparse
import base64
import ctypes
import datetime as dt
import hashlib
import http.client
import json
import math
import os
import re
import shlex
import stat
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
MAX_STATE_BYTES = 65536
MAX_RECEIPT_BYTES = 65536
MAX_RECORD_BYTES = 16384
MAX_PROBE_BODY_BYTES = 4096
MAX_REPLAY_POSTS_PER_RUN = 5
REPLAY_BACKOFF_SECONDS = 60
INCIDENT_URL = "http://127.0.0.1:3777/api/watchdog/v1/incidents"
MANIFEST_RELATIVE = Path("vendor/freellmapi/runtime-manifest.json")
SERVICE_PATHS = {
    "ryze": ("127.0.0.1", 3777, "/health"),
    "opencode": ("127.0.0.1", 4096, "/api/info"),
}
SERVICES = tuple(("ryze", "opencode", "freellmapi"))
PID_FILES = {"ryze": "ryze.pid", "opencode": "opencode.pid"}
PROBE_STATUSES = {
    "healthy", "unreachable", "http_error", "credential_unavailable", "restart_failed", "blocked",
}
INCIDENT_STATES = {"recovered", "restart_failed", "restart_denied_unverified_pid", "rollback_required"}
RECORD_STATES = INCIDENT_STATES | {"pre_recovery"}
INCIDENT_FIELDS = {
    "incidentId", "service", "state", "attempt", "started_at", "finished_at", "probe_status",
    "http_code", "pid", "installed_revision", "diagnostic_ref",
}


def utc_now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def parse_dotenv(path: Path, name: str) -> str:
    """Read one exact key without exposing it in exceptions or diagnostics."""
    try:
        with path.open("rb") as handle:
            raw = handle.read(MAX_STATE_BYTES + 1)
        if len(raw) > MAX_STATE_BYTES:
            return ""
        lines = raw.decode("utf-8").splitlines()
    except (OSError, UnicodeError):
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
            len(health_path) > 2048 or "?" in health_path or "#" in health_path or "\\" in health_path or
            any(ord(ch) <= 32 or ord(ch) == 127 for ch in health_path)):
        raise ValueError("invalid FreeLLMAPI health path")
    if data.get("defaultHost") != "127.0.0.1" or data.get("defaultPort") != 31415:
        raise ValueError("unexpected FreeLLMAPI loopback target")
    return "127.0.0.1", 31415, health_path


def _finite_number(value, *, integer: bool = False) -> bool:
    return (not isinstance(value, bool) and isinstance(value, (int, float)) and
            math.isfinite(value) and value >= 0 and (not integer or int(value) == value))


def _timestamp(value) -> dt.datetime | None:
    """Accept only bounded ISO timestamps with an explicit numeric UTC offset."""
    if not isinstance(value, str) or len(value) > 40 or "\r" in value or "\n" in value:
        return None
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
        offset = parsed.utcoffset()
    except (ValueError, TypeError, OverflowError):
        return None
    return parsed if parsed.tzinfo is not None and offset is not None else None


def _safe_timestamp(value: str) -> str:
    """Redact invalid clock output and use an explicit UTC offset."""
    parsed = _timestamp(value)
    if parsed is not None:
        return parsed.astimezone(dt.timezone.utc).isoformat(timespec="seconds")
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def _bounded_json_object(response, *, accepted: bool = False, ryze_health: bool = False) -> bool:
    """Read at most 4097 bytes and never persist or log the response body."""
    try:
        raw = response.read(MAX_PROBE_BODY_BYTES + 1)
        if not isinstance(raw, bytes) or len(raw) > MAX_PROBE_BODY_BYTES:
            return False
        body = json.loads(raw.decode("utf-8"))
        if not isinstance(body, dict):
            return False
        if ryze_health and body.get("ok") is not True:
            return False
        if accepted and body.get("accepted") is not True:
            return False
        if accepted and "duplicate" in body and not isinstance(body["duplicate"], bool):
            return False
        return True
    except (AttributeError, OSError, ValueError, TypeError, UnicodeError, http.client.HTTPException):
        return False


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class _NoProxyHandler(urllib.request.ProxyHandler):
    def proxy_open(self, req, proxy, type):
        # Returning None tells urllib to perform its direct loopback connection.
        return None


def _loopback_opener():
    """Disable proxies so credentials cannot leave the fixed loopback targets."""
    return urllib.request.build_opener(_NoProxyHandler({}), _NoRedirectHandler()).open


@dataclass(frozen=True)
class ProbeResult:
    status: str
    http_code: int | None = None


class HttpProber:
    """HTTP is restricted to the three exact loopback GET targets."""
    ALLOWED = {(3777, "/health"), (4096, "/api/info"), (31415, "/v1/models")}

    def __init__(self, timeout: float = PROBE_TIMEOUT_SECONDS, opener=None):
        self.timeout = timeout
        self.opener = opener if opener is not None else _loopback_opener()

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
                healthy = 200 <= code < 300
                if healthy and port == 3777:
                    healthy = _bounded_json_object(response, ryze_health=True)
                return ProbeResult("healthy" if healthy else "http_error", code)
        except urllib.error.HTTPError as exc:
            # The bundled gateway intentionally requires auth for /v1/models;
            # 401/403 proves its fixed local HTTP service is alive. Redirects
            # become HTTPError and never cause a second request.
            code = int(exc.code)
            return ProbeResult("healthy" if port == 31415 and code in (401, 403) else "http_error", code)
        except (OSError, TimeoutError, urllib.error.URLError, ValueError, http.client.HTTPException):
            return ProbeResult("unreachable")


def _sync_directory(path: Path) -> None:
    """Persist a rename/unlink on platforms that support directory fsync.

    Windows has no directory-fsync contract. File data is still flushed before
    rename; native power-loss durability remains a Windows acceptance gate.
    """
    if os.name == "nt":
        return
    descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _ensure_directory(path: Path) -> None:
    missing = []
    current = path
    while not current.exists():
        missing.append(current)
        if current.parent == current:
            break
        current = current.parent
    path.mkdir(parents=True, exist_ok=True)
    for created in reversed(missing):
        _sync_directory(created.parent)


def _read_json_bounded(path: Path, limit: int):
    with path.open("rb") as handle:
        metadata = os.fstat(handle.fileno())
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_size > limit:
            raise ValueError("unsafe bounded state file")
        raw = handle.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("oversized bounded state file")
    return json.loads(raw.decode("utf-8"))


def _atomic_json(path: Path, value: dict, limit: int) -> None:
    encoded = (json.dumps(value, separators=(",", ":"), ensure_ascii=True, allow_nan=False) + "\n").encode("utf-8")
    if len(encoded) > limit:
        raise ValueError("bounded JSON output exceeded")
    _ensure_directory(path.parent)
    temp = path.with_name(path.name + ".tmp-" + uuid.uuid4().hex)
    try:
        with temp.open("xb") as handle:
            handle.write(encoded)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp, path)
        _sync_directory(path.parent)
    finally:
        temp.unlink(missing_ok=True)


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
                 clock: Callable[[], float] = time.monotonic,
                 iso_clock: Callable[[], str] = utc_now,
                 boot_id: Callable[[], str] | None = None,
                 ):
        self.install_dir, self.data_dir = install_dir, data_dir
        self.incident_dir = data_dir / "incidents"
        self.activity_file = data_dir / "activity.json"
        self.state_file = data_dir / "policy-state.json"
        self.receipt_file = data_dir / "incident-receipts.json"
        self.prober = prober or HttpProber()
        self.process_info = process_info or windows_process_info
        self.invoke = invoke or self.invoke_fixed_script
        self.post_incident = post_incident or self.post_incident_to_ryze
        self.clock, self.iso_clock = clock, iso_clock
        self._boot_id = boot_id or _host_boot_id
        self._boot_marker: str | None = None
        self._policy_error: str | None = None
        self._receipt_error: str | None = None
        self._receipts: list[dict] = []
        self._replay_not_before = 0.0
        self._receipt_ready = False
        self.failure_counts = {key: 0 for key in SERVICES}
        self.restart_times: dict[str, list[float]] = {key: [] for key in self.failure_counts}
        self.restart_wall_times: dict[str, list[float]] = {key: [] for key in self.failure_counts}
        self.last_restart: dict[str, float] = {}
        self.last_restart_wall: dict[str, float] = {}
        self.rollback_required = False
        self.activity = "starting"
        self.current_service: str | None = None
        self.last_probe_results: dict[str, ProbeResult] = {}
        self.last_check_at: str | None = None
        self.last_recovery: dict | None = None
        self.manifest_target = load_freellmapi_target(install_dir / MANIFEST_RELATIVE)
        self._load_policy()
        self._load_receipts()
        if self.rollback_required:
            self.activity = "rollback_required"

    def _now(self) -> float:
        value = self.clock()
        if not _finite_number(value):
            raise ValueError("unknown monotonic time")
        return float(value)

    def _wall_now(self) -> float:
        value = time.time()
        if not _finite_number(value):
            raise ValueError("unknown wall time")
        return float(value)

    def _load_boot_marker(self) -> str:
        value = self._boot_id()
        if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", value):
            raise ValueError("unknown host boot identity")
        self._boot_marker = value
        return value

    def _policy_payload(self, now: float, wall: float, marker: str) -> dict:
        return {
            "schemaVersion": 1,
            "bootId": marker,
            "monotonicAnchor": now,
            "wallAnchor": wall,
            "rollbackRequired": self.rollback_required,
            "services": {
                key: {
                    "failureCount": self.failure_counts[key],
                    "restartTimes": list(self.restart_times[key]),
                    "restartWallTimes": list(self.restart_wall_times[key]),
                    "lastRestart": self.last_restart.get(key),
                    "lastRestartWall": self.last_restart_wall.get(key),
                } for key in SERVICES
            },
        }

    def _persist_policy(self, rollback: bool | None = None) -> bool:
        if self._policy_error:
            return False
        try:
            now, wall, marker = self._now(), self._wall_now(), self._load_boot_marker()
            next_rollback = self.rollback_required if rollback is None else rollback
            payload = self._policy_payload(now, wall, marker)
            payload["rollbackRequired"] = next_rollback
            _atomic_json(self.state_file, payload, MAX_STATE_BYTES)
            self.rollback_required = next_rollback
            return True
        except (OSError, ValueError, TypeError):
            self._policy_error = "policy_persistence_unavailable"
            return False

    def _load_policy(self) -> None:
        try:
            now, wall, marker = self._now(), self._wall_now(), self._load_boot_marker()
        except (OSError, ValueError, TypeError):
            self._policy_error = "unknown_timing_or_boot_identity"
            return
        try:
            data = _read_json_bounded(self.state_file, MAX_STATE_BYTES)
        except FileNotFoundError:
            return
        except (OSError, ValueError, TypeError):
            self._policy_error = "invalid_policy_state"
            return
        try:
            if (not isinstance(data, dict) or
                    set(data) != {"schemaVersion", "bootId", "monotonicAnchor", "wallAnchor", "rollbackRequired", "services"} or
                    data["schemaVersion"] != 1 or not isinstance(data["rollbackRequired"], bool) or
                    not _finite_number(data["monotonicAnchor"]) or not _finite_number(data["wallAnchor"]) or
                    not isinstance(data["bootId"], str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", data["bootId"]) or
                    not isinstance(data["services"], dict) or
                    set(data["services"]) != set(SERVICES)):
                raise ValueError("invalid policy schema")
            same_boot = data["bootId"] == marker
            monotonic_delta = max(0.0, now - float(data["monotonicAnchor"]))
            wall_now = wall
            for key in SERVICES:
                service = data["services"][key]
                if not isinstance(service, dict) or set(service) != {
                    "failureCount", "restartTimes", "restartWallTimes", "lastRestart", "lastRestartWall",
                }:
                    raise ValueError("invalid service schema")
                failures = service["failureCount"]
                times, saved_walls = service["restartTimes"], service["restartWallTimes"]
                if not _finite_number(failures, integer=True) or failures > FAILURES_TO_RESTART:
                    raise ValueError("invalid failure count")
                if (not isinstance(times, list) or not isinstance(saved_walls, list) or
                        len(times) != len(saved_walls) or len(times) > MAX_RESTARTS):
                    raise ValueError("invalid restart budget")
                if any(not _finite_number(value) for value in times + saved_walls):
                    raise ValueError("invalid timing state")
                if any(left > right for left, right in zip(times, times[1:])) or any(
                        left > right for left, right in zip(saved_walls, saved_walls[1:])):
                    raise ValueError("unordered restart budget")
                last, last_wall = service["lastRestart"], service["lastRestartWall"]
                if (last is None) != (last_wall is None):
                    raise ValueError("incomplete restart state")
                if last is not None:
                    if not times or not _finite_number(last) or not _finite_number(last_wall) or last != times[-1]:
                        raise ValueError("invalid last restart")
                if not times and last is not None:
                    raise ValueError("restart without budget charge")
                self.restart_wall_times[key] = list(saved_walls)
                if times:
                    if same_boot:
                        converted = [value + monotonic_delta for value in times]
                        converted_last = None if last is None else last + monotonic_delta
                    else:
                        converted = [max(0.0, now - max(0.0, wall_now - value)) for value in saved_walls]
                        converted_last = None if last is None else max(0.0, now - max(0.0, wall_now - last_wall))
                    self.restart_times[key] = converted
                    if converted_last is not None:
                        self.last_restart[key] = converted_last
                self.failure_counts[key] = int(failures)
                self.last_restart_wall[key] = last_wall if last_wall is not None else None
                if last_wall is None:
                    self.last_restart_wall.pop(key, None)
            self.rollback_required = data["rollbackRequired"]
        except (ValueError, TypeError, OverflowError):
            self._policy_error = "invalid_policy_state"

    def _load_receipts(self) -> None:
        try:
            data = _read_json_bounded(self.receipt_file, MAX_RECEIPT_BYTES)
        except FileNotFoundError:
            self._receipt_ready = True
            return
        except (OSError, ValueError, TypeError):
            self._receipt_error = "invalid_receipt_state"
            return
        try:
            if not isinstance(data, dict) or set(data) != {"schemaVersion", "receipts"} or data["schemaVersion"] != 1:
                raise ValueError("invalid receipt schema")
            if not isinstance(data["receipts"], list) or len(data["receipts"]) > MAX_INCIDENT_FILES:
                raise ValueError("invalid receipt bound")
            seen = set()
            for receipt in data["receipts"]:
                if not isinstance(receipt, dict) or set(receipt) != {"incidentId", "diagnosticRef", "sha256"}:
                    raise ValueError("invalid receipt")
                incident_id, ref, digest = receipt["incidentId"], receipt["diagnosticRef"], receipt["sha256"]
                if (not isinstance(incident_id, str) or not re.fullmatch(r"[a-f0-9-]{16,64}", incident_id) or
                        not isinstance(ref, str) or not re.fullmatch(r"incident-[a-f0-9-]{16,64}\.json", ref) or
                        not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest) or
                        ref != "incident-" + incident_id + ".json" or incident_id in seen):
                    raise ValueError("unsafe receipt")
                seen.add(incident_id)
            self._receipts = list(data["receipts"])
            self._receipt_ready = True
        except (ValueError, TypeError):
            self._receipt_error = "invalid_receipt_state"

    def _persist_receipts(self, receipts: list[dict]) -> bool:
        if self._receipt_error or len(receipts) > MAX_INCIDENT_FILES:
            return False
        try:
            _atomic_json(self.receipt_file, {"schemaVersion": 1, "receipts": receipts}, MAX_RECEIPT_BYTES)
            self._receipts = receipts
            self._receipt_ready = True
            return True
        except (OSError, ValueError, TypeError):
            self._receipt_error = "receipt_persistence_unavailable"
            return False

    def _storage_ready(self) -> bool:
        return self._policy_error is None and self._receipt_error is None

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
        try:
            if service == "ryze":
                restart = self.install_dir / "scripts/windows/Restart-Ryze-ForWatchdog.ps1"
                if not restart.is_file():
                    return False
                return self._run_fixed_command(
                    ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(restart)], 300
                ) == 0
            if service not in {"ryze", "opencode", "freellmapi"} or not start.is_file() or not stop.is_file():
                return False
            stop_result = self._run_fixed_command(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(stop), "-WatchdogRestart"], 60)
            if stop_result != 0:
                return False
            start_result = self._run_fixed_command(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(start), "-WatchdogRestart"], 240)
            return start_result == 0
        except (OSError, subprocess.SubprocessError):
            return False

    def post_incident_to_ryze(self, incident: dict, *, opener=None) -> bool:
        token = parse_dotenv(self.install_dir / ".env", "RYZE_WORKER_TOKEN")
        if not token or len(token) > 512 or any(ch in token for ch in "\r\n"):
            return False
        request = urllib.request.Request(INCIDENT_URL,
            data=json.dumps(incident, separators=(",", ":")).encode("utf-8"),
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json", "Accept": "application/json"},
            method="POST")
        try:
            with (opener if opener is not None else _loopback_opener())(request, timeout=PROBE_TIMEOUT_SECONDS) as response:
                return 200 <= int(response.status) < 300 and _bounded_json_object(response, accepted=True)
        except (OSError, TimeoutError, urllib.error.URLError, ValueError, http.client.HTTPException):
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
        return results

    def _pid_path(self, service: str) -> Path:
        if service in PID_FILES:
            return self.data_dir.parent / PID_FILES[service]
        return self.data_dir.parent / "freellmapi-sidecar" / "freellmapi.pid"

    @staticmethod
    def _command_tokens(command: str) -> list[str]:
        try:
            return shlex.split(command, posix=False)
        except ValueError:
            return []

    def _exact_command_path(self, service: str, command: str) -> bool:
        relative = {"ryze": Path("dist/index.js"), "freellmapi": Path("server/dist/index.js"),
                    "opencode": Path("node_modules/@opencode/cli/bin/opencode.exe")}.get(service)
        if relative is None:
            return False
        expected_path = self.install_dir / relative
        try:
            if not expected_path.is_file():
                return False
            expected = os.path.normcase(os.path.realpath(expected_path))
            matches = []
            for token in self._command_tokens(command):
                candidate = token.strip('"')
                if candidate and os.path.normcase(os.path.realpath(candidate)) == expected:
                    matches.append(candidate)
            return len(matches) == 1
        except (OSError, ValueError, TypeError):
            return False

    def _authorized_pid(self, service: str) -> int | None:
        """Return live verified PID, 0 for a valid stale record, None if unverified."""
        try:
            with self._pid_path(service).open("rb") as handle:
                encoded = handle.read(65)
            if len(encoded) > 64:
                return None
            raw = encoded.decode("ascii").strip()
            if not re.fullmatch(r"[1-9][0-9]{0,8}", raw):
                return None
            pid = int(raw)
        except (OSError, ValueError, AttributeError):
            return None
        try:
            info = self.process_info(pid)
            if not info:
                return 0  # Safe to invoke a fixed starter: there is no process to signal.
            name, command = info
            if not isinstance(name, str) or not isinstance(command, str):
                return None
            tokens = self._command_tokens(command)
            if service in {"ryze", "freellmapi"}:
                ok = name.lower() in {"node", "node.exe"} and self._exact_command_path(service, command)
            elif service == "opencode":
                ok = (name.lower() in {"opencode", "opencode.exe"} and
                      self._exact_command_path(service, command) and len(tokens) >= 2 and
                      tokens[1].strip('"').lower() == "serve")
            else:
                return None
            return pid if ok else None
        except (OSError, ValueError, TypeError, AttributeError):
            # A failed process query is not proof that the target is absent.
            raise RuntimeError("process verification unavailable") from None

    def _write_activity(self) -> None:
        """Atomically publish bounded, secret-free state for the local dashboard."""
        activity = {
            "schemaVersion": 1,
            "pid": os.getpid(),
            "activity": "rollback_required" if not self._storage_ready() else self.activity,
            "currentService": self.current_service,
            "updatedAt": _safe_timestamp(self.iso_clock()),
            "lastCheckAt": self.last_check_at,
            "serviceStatuses": {key: value.status for key, value in self.last_probe_results.items()},
            "failureCounts": dict(self.failure_counts),
            "restartCounts": {key: min(len(value), MAX_RESTARTS) for key, value in self.restart_times.items()},
            "rollbackRequired": self.rollback_required or not self._storage_ready(),
            "lastRecovery": self.last_recovery,
        }
        try:
            _atomic_json(self.activity_file, activity, MAX_STATE_BYTES)
        except (OSError, ValueError, TypeError):
            pass

    def _retained_files(self) -> list[Path]:
        """Include pre-recovery diagnostics in the same hard 50-file budget."""
        if not self.incident_dir.exists():
            return []
        if self.incident_dir.is_symlink() or not self.incident_dir.is_dir():
            raise ValueError("unsafe incident directory")
        files = []
        for item in self.incident_dir.iterdir():
            if not re.fullmatch(r"(?:incident|diagnostic)-[a-f0-9-]{16,64}\.json", item.name):
                continue
            metadata = item.lstat()
            if not stat.S_ISREG(metadata.st_mode):
                raise ValueError("unsafe retained record")
            files.append(item)
        return sorted(files, key=lambda item: (item.stat().st_mtime_ns, item.name))

    def _remove_receipted_file(self, path: Path) -> bool:
        try:
            path.unlink(missing_ok=True)
            _sync_directory(path.parent)
            remaining = [receipt for receipt in self._receipts if receipt["diagnosticRef"] != path.name]
            return self._persist_receipts(remaining)
        except OSError:
            self._receipt_error = "receipt_cleanup_unavailable"
            return False

    def _retain_slots(self, required: int) -> bool:
        if required < 0 or required > MAX_INCIDENT_FILES:
            return False
        try:
            files = self._retained_files()
            # Only remove a receipt whose file is already absent. A newer retained
            # incident with the same stable ID must never be silently replayed.
            current = {path.name: path for path in files}
            active_receipts = []
            for receipt in self._receipts:
                if receipt["diagnosticRef"] in current:
                    active_receipts.append(receipt)
            if len(active_receipts) != len(self._receipts) and not self._persist_receipts(active_receipts):
                return False
            receipted = {receipt["diagnosticRef"] for receipt in self._receipts}
            for path in files:
                if len(files) + required <= MAX_INCIDENT_FILES:
                    break
                if path.name not in receipted:
                    continue  # Never evict a diagnostic or undelivered incident.
                if not self._remove_receipted_file(path):
                    return False
                files.remove(path)
            retained = len(files) + required <= MAX_INCIDENT_FILES
            if not retained:
                self._receipt_error = "retained_record_capacity_exhausted"
            return retained
        except (OSError, ValueError, TypeError):
            self._receipt_error = "retained_record_storage_unavailable"
            return False

    def _new_incident(self, service: str, status: str, code: int | None, pid: int | None,
                      started_at: str, finished_at: str, state: str, attempt: int, incident_id: str) -> dict:
        if service not in SERVICES or state not in RECORD_STATES:
            raise ValueError("invalid incident identity")
        start = _timestamp(started_at) or _timestamp(_safe_timestamp(started_at))
        finish = _timestamp(finished_at) or _timestamp(_safe_timestamp(finished_at))
        if finish < start:
            finish = start
        bounded_attempt = int(attempt) if _finite_number(attempt, integer=True) and attempt <= MAX_RESTARTS else 0
        return {
            "incidentId": incident_id, "service": service,
            "state": state, "attempt": min(max(bounded_attempt, 0), MAX_RESTARTS),
            "started_at": start.astimezone(dt.timezone.utc).isoformat(timespec="seconds"),
            "finished_at": finish.astimezone(dt.timezone.utc).isoformat(timespec="seconds"),
            "probe_status": status if status in PROBE_STATUSES else "blocked",
            "http_code": code if _finite_number(code, integer=True) and 100 <= code <= 599 else None,
            "pid": pid if _finite_number(pid, integer=True) and 1 <= pid <= 4294967295 else None,
            "installed_revision": self._installed_revision(),
            "diagnostic_ref": "incident-" + incident_id + ".json",
        }

    def _write_diagnostic(self, service: str, result: ProbeResult, pid: int | None,
                          started_at: str, attempt: int) -> tuple[str, Path] | None:
        # Reserve both the pre-recovery diagnostic and its eventual final incident.
        # There is only one watchdog writer; no 51st record is created transiently.
        if self._policy_error or not self._receipt_ready or not self._retain_slots(2):
            return None
        incident_id = str(uuid.uuid4())
        try:
            record = self._new_incident(service, result.status, result.http_code, pid, started_at,
                                        self.iso_clock(), "pre_recovery", attempt, incident_id)
        except (ValueError, TypeError, OverflowError):
            self._policy_error = "invalid_incident"
            return None
        path = self.incident_dir / ("diagnostic-" + incident_id + ".json")
        try:
            _atomic_json(path, record, MAX_RECORD_BYTES)
            return incident_id, path
        except (OSError, ValueError, TypeError):
            self._policy_error = "diagnostic_persistence_unavailable"
            return None

    def _write_incident(self, service: str, status: str, code: int | None, pid: int | None,
                        started_at: str, finished_at: str, state: str, attempt: int,
                        *, incident_id: str | None = None, pre_diagnostic: Path | None = None) -> bool:
        if self._policy_error or not self._receipt_ready or not self._retain_slots(1):
            return False
        incident_id = incident_id or str(uuid.uuid4())
        if not isinstance(incident_id, str) or not re.fullmatch(r"[a-f0-9-]{16,64}", incident_id):
            self._policy_error = "invalid_incident"
            return False
        try:
            record = self._new_incident(service, status, code, pid, started_at, finished_at, state, attempt, incident_id)
        except (ValueError, TypeError, OverflowError):
            self._policy_error = "invalid_incident"
            return False
        path = self.incident_dir / record["diagnostic_ref"]
        try:
            _atomic_json(path, record, MAX_RECORD_BYTES)
            if pre_diagnostic is not None:
                pre_diagnostic.unlink(missing_ok=True)
                _sync_directory(pre_diagnostic.parent)
        except (OSError, ValueError, TypeError):
            self._policy_error = "incident_persistence_unavailable"
            return False
        self.last_recovery = {"service": service, "state": state, "attempt": attempt, "finishedAt": record["finished_at"]}
        self._write_activity()
        if self._storage_ready() and self.last_probe_results.get("ryze", ProbeResult("blocked")).status == "healthy":
            self._replay_incidents()
        return True

    @staticmethod
    def clock_ns() -> int:
        # Retained for source compatibility; stable record identity is now UUID-based.
        return time.time_ns()

    def _installed_revision(self) -> str:
        try:
            with (self.install_dir / "ryze-source-revision.txt").open("rb") as handle:
                complete = handle.read(42)
            if len(complete) == 40:
                value = complete.decode("ascii")
            elif len(complete) == 41 and complete.endswith(b"\n"):
                value = complete[:-1].decode("ascii")
            else:
                return "unknown"
            if re.fullmatch(r"[0-9a-fA-F]{40}", value):
                return value.lower()
        except (OSError, UnicodeError, ValueError):
            pass
        try:
            with (self.install_dir / "package.json").open("rb") as handle:
                raw = handle.read(MAX_STATE_BYTES + 1)
            if len(raw) > MAX_STATE_BYTES:
                return "unknown"
            package = json.loads(raw.decode("utf-8"))
            version = package.get("version")
            return f"package-{version}"[:40] if isinstance(version, str) and re.fullmatch(r"[0-9A-Za-z.+_-]{1,32}", version) else "unknown"
        except (OSError, ValueError, UnicodeError, AttributeError):
            return "unknown"

    def _valid_incident(self, record: dict, path: Path) -> bool:
        if not isinstance(record, dict) or set(record) != INCIDENT_FIELDS:
            return False
        if (record["service"] not in SERVICES or record["state"] not in INCIDENT_STATES or
                record["probe_status"] not in PROBE_STATUSES or
                not _finite_number(record["attempt"], integer=True) or record["attempt"] > MAX_RESTARTS or
                not isinstance(record["incidentId"], str) or not re.fullmatch(r"[a-f0-9-]{16,64}", record["incidentId"]) or
                record["diagnostic_ref"] != path.name or path.name != "incident-" + record["incidentId"] + ".json"):
            return False
        if record["http_code"] is not None and (not _finite_number(record["http_code"], integer=True) or not 100 <= record["http_code"] <= 599):
            return False
        if record["pid"] is not None and (not _finite_number(record["pid"], integer=True) or not 1 <= record["pid"] <= 4294967295):
            return False
        start, finish = _timestamp(record["started_at"]), _timestamp(record["finished_at"])
        if start is None or finish is None or finish < start or _safe_timestamp(record["started_at"]) != record["started_at"] or _safe_timestamp(record["finished_at"]) != record["finished_at"]:
            return False
        revision = record["installed_revision"]
        return isinstance(revision, str) and bool(re.fullmatch(r"[a-f0-9]{40}|package-[0-9A-Za-z.+_-]{1,32}|unknown", revision))

    def _replay_incidents(self) -> None:
        """At-least-once POST with stable IDs; the API deduplicates receipts.

        A crash between acceptance and receipt fsync replays the same ID. We do
        not invent a "once only" delivery claim, and do not delete unacknowledged
        files. Acknowledged records stay for local history; capacity trimming
        persists the smaller receipt set before deleting the oldest acknowledged
        record. No acknowledged record is re-POSTed merely for local retention.
        """
        if self._policy_error or not self._receipt_ready or self.last_probe_results.get("ryze", ProbeResult("blocked")).status != "healthy":
            return
        try:
            if self._now() < self._replay_not_before:
                return
        except ValueError:
            self._receipt_error = "unknown_replay_timing"
            return
        if not self._retain_slots(0):
            return
        attempted = 0
        for path in self._retained_files():
            if path.name.startswith("diagnostic-"):
                continue
            try:
                record = _read_json_bounded(path, MAX_RECORD_BYTES)
            except (OSError, ValueError, TypeError):
                self._receipt_error = "invalid_retained_incident"
                return
            if not self._valid_incident(record, path):
                self._receipt_error = "invalid_retained_incident"
                return
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            receipt = next((item for item in self._receipts if item["incidentId"] == record["incidentId"]), None)
            if receipt is not None:
                if receipt["sha256"] != digest:
                    self._receipt_error = "changed_acknowledged_incident"
                    return
                continue
            if attempted >= MAX_REPLAY_POSTS_PER_RUN:
                return
            attempted += 1
            # The receipt list is capped too. Free an old delivered slot by
            # removing its file, then fsyncing the smaller receipt set.
            if len(self._receipts) >= MAX_INCIDENT_FILES:
                current = {item.name for item in self._retained_files()}
                old = next((item for item in self._receipts if item["diagnosticRef"] in current), None)
                if old is None:
                    return
                if not self._remove_receipted_file(self.incident_dir / old["diagnosticRef"]):
                    return
            try:
                accepted = bool(self.post_incident(record))
            except Exception:
                # Preserve the exact file/ID/hash for a bounded later retry.
                # BaseException remains a deliberate process-crash test signal.
                accepted = False
            if not accepted:
                try:
                    self._replay_not_before = self._now() + REPLAY_BACKOFF_SECONDS
                except ValueError:
                    self._receipt_error = "unknown_replay_timing"
                return
            next_receipts = list(self._receipts) + [{
                "incidentId": record["incidentId"], "diagnosticRef": path.name, "sha256": digest,
            }]
            if not self._persist_receipts(next_receipts):
                return

    def _attempt_restart(self, service: str, result: ProbeResult) -> None:
        if self.rollback_required or not self._storage_ready():
            return
        try:
            now, wall = self._now(), self._wall_now()
        except (ValueError, TypeError):
            self._policy_error = "unknown_timing"
            return
        restart_times = self.restart_times[service]
        if service in self.last_restart and now - self.last_restart[service] < COOLDOWN_SECONDS:
            self._persist_policy()
            return
        if len(restart_times) >= MAX_RESTARTS:
            if not self._persist_policy(rollback=True):
                return
            self.activity = "rollback_required"
            self._write_incident(service, result.status, result.http_code, None, self.iso_clock(), self.iso_clock(),
                                 "rollback_required", MAX_RESTARTS)
            return
        self.activity = "restarting"
        self.current_service = service
        self._write_activity()
        try:
            recorded_pid = self._authorized_pid(service)
        except (OSError, ValueError, TypeError, AttributeError, RuntimeError):
            self._policy_error = "pid_verification_unavailable"
            return
        if recorded_pid is None:
            self.failure_counts[service] = 0
            self._persist_policy()
            self._write_incident(service, result.status, result.http_code, None, self.iso_clock(), self.iso_clock(),
                                 "restart_denied_unverified_pid", len(restart_times) + 1)
            return
        pid = recorded_pid or None
        started = self.iso_clock()
        attempt = len(restart_times) + 1
        self.restart_times[service].append(now)
        self.restart_wall_times[service].append(wall)
        self.last_restart[service], self.last_restart_wall[service] = now, wall
        # The charged budget is durable before *any* subprocess invocation.
        if not self._persist_policy():
            return
        diagnostic = self._write_diagnostic(service, result, pid, started, attempt)
        if diagnostic is None:
            return
        incident_id, diagnostic_path = diagnostic
        try:
            invoked = bool(self.invoke(service))
        except (OSError, ValueError, TypeError, subprocess.SubprocessError):
            invoked = False
        self.failure_counts[service] = 0
        if not self._persist_policy():
            return
        recovery = ProbeResult("restart_failed")
        if invoked:
            recovery = self._probe_set().get(service, ProbeResult("unreachable"))
            self.last_probe_results[service] = recovery
            self.last_check_at = _safe_timestamp(self.iso_clock())
        state = "recovered" if recovery.status == "healthy" else "restart_failed"
        if attempt == MAX_RESTARTS and state == "restart_failed":
            state = "rollback_required"
            # Persist the circuit before publishing its incident. Crash recovery
            # can repeat this decision, but can never consume a fourth budget.
            if not self._persist_policy(rollback=True):
                return
            self.activity = "rollback_required"
        self._write_incident(service, recovery.status, recovery.http_code, pid, started, self.iso_clock(), state,
                             attempt, incident_id=incident_id, pre_diagnostic=diagnostic_path)

    def run_once(self) -> dict[str, ProbeResult]:
        self.activity = "checking"
        self.current_service = None
        self._write_activity()
        results = self._probe_set()
        self.last_probe_results = results
        self.last_check_at = _safe_timestamp(self.iso_clock())
        for service, result in results.items():
            if result.status == "healthy":
                self.failure_counts[service] = 0
            else:
                self.failure_counts[service] = min(FAILURES_TO_RESTART, self.failure_counts[service] + 1)
        if self._storage_ready() and not self._persist_policy():
            self.activity = "rollback_required"
            self.current_service = None
            self._write_activity()
            return results
        for service, result in results.items():
            if (result.status != "healthy" and self.failure_counts[service] >= FAILURES_TO_RESTART and
                    not self.rollback_required and self._storage_ready()):
                self._attempt_restart(service, result)
        self.activity = "rollback_required" if self.rollback_required or not self._storage_ready() else "monitoring"
        self.current_service = None
        self._replay_incidents()
        self._write_activity()
        return results

    def run_forever(self, stop: Callable[[], bool] = lambda: False) -> None:
        self.activity = "starting"
        self._write_activity()
        while not stop() and not self.rollback_required and self._storage_ready():
            start = self._now()
            self.run_once()
            deadline = start + max(0.0, INTERVAL_SECONDS - (self._now() - start))
            next_heartbeat = time.monotonic() + 5
            while not stop() and self._now() < deadline:
                time.sleep(min(0.25, max(0.0, deadline - self._now())))
                if time.monotonic() >= next_heartbeat:
                    self._write_activity()
                    next_heartbeat = time.monotonic() + 5
        if self.rollback_required or not self._storage_ready():
            self.activity = "rollback_required"
        self._write_activity()


def _host_boot_id() -> str:
    """Linux boot UUID; Windows approximate boot wall time from OS uptime.

    On Windows the uptime-derived boot time is quantized to one minute. A
    differing marker takes the conservative persisted-wall-clock age path;
    a matching marker keeps all subsequent decisions monotonic. Unknown hosts
    fail closed rather than treating a rebooted counter as elapsed time.
    """
    if os.name == "nt":
        try:
            uptime_ms = int(ctypes.windll.kernel32.GetTickCount64())
            boot_epoch = int(time.time() - uptime_ms / 1000.0) // 60
            return "windows-boot-" + str(boot_epoch)
        except (OSError, ValueError, OverflowError, AttributeError):
            return ""
    try:
        with Path("/proc/sys/kernel/random/boot_id").open("rb") as handle:
            return handle.read(129).decode("ascii").strip()
    except (OSError, UnicodeError):
        return ""


def windows_process_info(pid: int) -> tuple[str, str] | None:
    """Return CIM identity, None only for a confirmed missing PID; never signal."""
    if os.name != "nt":
        return None
    script = (f"$ErrorActionPreference='Stop'; try {{ $p=Get-CimInstance Win32_Process -Filter 'ProcessId = {int(pid)}' -ErrorAction Stop; "
              "if ($p) { [Console]::Out.WriteLine((ConvertTo-Json -Compress @{Name=$p.Name;CommandLine=$p.CommandLine})) } "
              "else { [Console]::Out.WriteLine('null') } } catch { [Console]::Error.WriteLine('inspection failed'); exit 2 }")
    try:
        result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
                                capture_output=True, text=True, timeout=5, check=False, shell=False)
        if result.returncode != 0:
            raise RuntimeError("process verification unavailable")
        payload = json.loads(result.stdout.strip())
        if payload is None:
            return None
        if (not isinstance(payload, dict) or set(payload) != {"Name", "CommandLine"} or
                not isinstance(payload["Name"], str) or not isinstance(payload["CommandLine"], str)):
            raise RuntimeError("process verification unavailable")
        return payload["Name"], payload["CommandLine"]
    except (OSError, subprocess.SubprocessError, ValueError, TypeError, json.JSONDecodeError):
        raise RuntimeError("process verification unavailable") from None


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
        return 3 if watchdog.rollback_required or not watchdog._storage_ready() else 0
    finally:
        lock.release()


if __name__ == "__main__":
    raise SystemExit(main())
