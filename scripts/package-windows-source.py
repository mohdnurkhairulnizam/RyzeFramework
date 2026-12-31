#!/usr/bin/env python3
"""Build and audit a Ryze Windows source-update ZIP from one Git revision.

The ZIP must be produced by ``git archive`` so that the repository's
``.gitattributes`` line-ending rules are applied. ``Update-Ryze.ps1`` verifies
``scripts/windows/Apply-RyzeRestore.ps1`` and ``scripts/windows/validate-restore-db.mjs``
against ``scripts/windows/restore-deployment-manifest.json``; the manifest pins
the Windows CRLF form of those files. A package built from a plain working-tree
copy can therefore be rejected on the owner's machine before any file is
changed. This script refuses to emit such a package.

Usage:
    python3 scripts/package-windows-source.py --revision HEAD --output out.zip
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

PREFIX = "RyzeFramework/"
EXCLUDED_ENTRIES = {"RyzeFramework/.env.example", "RyzeFramework/.env.standalone"}
REQUIRED_FILES = [
    "package.json",
    "pnpm-workspace.yaml",
    "ryze-source-revision.txt",
    "Install-Ryze.cmd",
    "Install-FreeLLMAPI.cmd",
    "Setup-BrowserUse.cmd",
    "Start-Ryze.cmd",
    "Stop-Ryze.cmd",
    "Manage-KoboldCpp.cmd",
    "Update-Ryze.cmd",
    "scripts/windows/Install-Ryze.ps1",
    "scripts/windows/Install-MemPalaceRuntime.ps1",
    "scripts/windows/Install-BrowserUse.ps1",
    "scripts/windows/Manage-FreeLLMAPI.ps1",
    "scripts/windows/Manage-KoboldCpp.ps1",
    "scripts/windows/Start-Ryze.ps1",
    "scripts/windows/Stop-Ryze.ps1",
    "scripts/windows/Update-Ryze.ps1",
    "scripts/windows/Set-RyzeLocalDataPermissions.ps1",
    "scripts/windows/restore-deployment-manifest.json",
    "scripts/windows/ensure-opencode-config.mjs",
    "scripts/windows/Start-Watchdog.cmd",
    "scripts/windows/Stop-Watchdog.cmd",
    "scripts/windows/Stop-Watchdog.ps1",
    "scripts/windows/Get-WatchdogStatus.ps1",
    "scripts/windows/Test-RyzeWatchdogRestart.ps1",
    "scripts/windows/Restart-Ryze-ForWatchdog.ps1",
    "scripts/windows/Invoke-RyzeTimer.ps1",
    "watchdog/ryze_watchdog.py",
    "tests/test_ryze_watchdog.py",
    "server/watchdogActivity.ts",
    "server/watchdogActivity.test.ts",
    "worker/ryze_timer_runner.py",
    "worker/test_timer_runner.py",
    "server/runtimeServicePreferences.ts",
    "server/restoreRuntimeServices.ts",
    "server/watchdogApi.ts",
    "drizzle/sqlite/0015_watchdog_recovery_incidents.sql",
    "drizzle/sqlite/0016_fearless_storm.sql",
    "drizzle/sqlite/0017_flashy_lizard.sql",
    "drizzle/sqlite/0018_slim_wasp.sql",
    "drizzle/sqlite/0019_skill_catalog_lifecycle.sql",
    "drizzle/sqlite/0022_telegram_subadmin_username_compat.sql",
    "drizzle/sqlite/meta/_journal.json",
    "drizzle/schema.ts",
    "server/eccCatalogSnapshot.ts",
    "server/skillCatalog.ts",
    "server/skillCatalogGovernance.ts",
    "server/skillCatalogTelegram.ts",
    "server/skillRegistry.ts",
    "server/routers/ryze.ts",
    "server/workerApi.ts",
    "client/src/components/SkillCatalogPanel.tsx",
    "client/src/pages/Home.tsx",
    "README.md",
    "docs/ryze-playbook.md",
    "docs/windows-installation.md",
    "docs/windows-koboldcpp-deployment.md",
    "docs/browser-use-integration.md",
    "docs/LIVE-TEST-GUIDE-WS2-Browser-Use-2026-12-19.md",
    "docs/stage-3-completion-matrix-2026-12-26.md",
    "docs/stage-3-continuation-ledger.md",
    "docs/ws2-owner-runbook-hyperv-vm-worker.md",
    "scripts/windows/Backup-Ryze.ps1",
    "scripts/windows/Validate-BackupPackage.ps1",
    "scripts/windows/validate-backup-package.mjs",
    "scripts/windows/Run-WP3-Synthetic-Deployment.ps1",
    "scripts/windows/wp3-synthetic-sqlite.mjs",
    "scripts/windows/Apply-RyzeRestore.ps1",
    "scripts/windows/validate-restore-db.mjs",
    "scripts/sandbox/ryze-hyperv-vm-worker.ps1",
    "scripts/sandbox/windows-hyperv-vm-probe.ts",
    "scripts/sandbox/worker/worker.mjs",
    "server/sandboxHypervWorkerProvider.ts",
    "server/governedExecutableSkills.hypervVm.windows.test.ts",
    "server/recoveryIncidentNotifications.ts",
    "server/recoveryIncidentLearning.ts",
    "drizzle/sqlite/0035_local_ai_registry_and_benchmarks.sql",
    "drizzle/sqlite/0036_owner_automations.sql",
    "drizzle/sqlite/0037_owner_subagents.sql",
    "drizzle/sqlite/0038_telegram_private_sessions.sql",
    "drizzle/sqlite/0039_local_ai_provider_mode.sql",
]
FORBIDDEN = [
    (r"(^|/)\.env(\.|$)", "environment file"),
    (r"(^|/)\.git/", "git metadata"),
    (r"(^|/)node_modules/", "dependency tree"),
    (r"(^|/)dist/", "build output"),
    (r"\.(sqlite|sqlite3|db|db-wal|db-shm)$", "database"),
    (r"\.log$", "log"),
    (r"\.zip$", "archive"),
    (r"\.gguf$", "local model weight"),
    (r"(^|/)koboldcpp(?:[-_][^/]+)?\.exe$", "local inference runtime executable"),
    (r"(^|/)data/", "runtime data"),
    (r"\.pem$|\.key$|\.session$", "secret material"),
]
RESERVED = re.compile(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)", re.IGNORECASE)
FIRST_RUN_SETUP_FILES = [
    "client/src/pages/Home.tsx",
    "README.md",
    "worker/README.md",
    "docs/ryze-playbook.md",
    "docs/windows-installation.md",
    "docs/stage-1-task-breakdown.md",
    "scripts/windows/Install-Ryze.ps1",
    "scripts/windows/Install-BrowserUse.ps1",
    "scripts/windows/Start-Ryze.ps1",
    "scripts/windows/Start-TelegramWorker.ps1",
    "scripts/windows/Invoke-RyzeTimer.ps1",
]
LEGACY_CONFIGURATION_COMMANDS = (
    "Configure-FreeLLMAPI.cmd",
    "Configure-TelegramWorker.cmd",
    "Configure-FreeLLMAPI.ps1",
    "Configure-TelegramWorker.ps1",
)
WINDOWS_DEPLOYMENT_SCRIPTS = (
    "scripts/windows/Install-Ryze.ps1",
    "scripts/windows/Update-Ryze.ps1",
)


def run_git(args: list[str]) -> bytes:
    return subprocess.run(["git", *args], check=True, capture_output=True).stdout


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--revision", default="HEAD")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    revision = run_git(["rev-parse", args.revision]).decode().strip()
    output = Path(args.output).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    failures: list[str] = []

    with tempfile.TemporaryDirectory() as temp:
        raw = Path(temp) / "raw.zip"
        run_git(["archive", "--format=zip", f"--prefix={PREFIX}", "-o", str(raw), revision])
        with zipfile.ZipFile(raw) as source, zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as target:
            for info in source.infolist():
                name = info.filename
                if name == f"{PREFIX}ryze-source-revision.txt":
                    continue
                if name in EXCLUDED_ENTRIES or name.lower().endswith(".zip"):
                    continue
                target.writestr(info, source.read(name))
            marker = zipfile.ZipInfo(f"{PREFIX}ryze-source-revision.txt", date_time=(1980, 1, 1, 0, 0, 0))
            marker.compress_type = zipfile.ZIP_DEFLATED
            target.writestr(marker, f"{revision}\n")

    with zipfile.ZipFile(output) as archive:
        if archive.testzip() is not None:
            failures.append("ZIP integrity check failed")
        names = archive.namelist()
        files = [name for name in names if not name.endswith("/")]

        missing = [path for path in REQUIRED_FILES if f"{PREFIX}{path}" not in names]
        if missing:
            failures.append(f"missing required files: {missing}")

        # Keep fresh-install setup inside Ryze Settings. Legacy config commands
        # must not reappear in first-run dashboard, installer, startup, or guides.
        for path in FIRST_RUN_SETUP_FILES:
            entry_name = f"{PREFIX}{path}"
            if entry_name not in names:
                continue
            content = archive.read(entry_name).decode("utf-8", errors="replace")
            for command in LEGACY_CONFIGURATION_COMMANDS:
                if command in content:
                    failures.append(f"fresh-install guidance references legacy setup command {command}: {path}")

        # The lockfile package contains the Windows SQLite prebuild. Do not
        # force reinstall or rebuild it from source during Windows deployment.
        for path in WINDOWS_DEPLOYMENT_SCRIPTS:
            entry_name = f"{PREFIX}{path}"
            if entry_name not in names:
                continue
            content = archive.read(entry_name).decode("utf-8", errors="replace")
            if re.search(r"Invoke-Pnpm\s+install\b[^\r\n]*\s--force\b", content, re.IGNORECASE):
                failures.append(f"Windows deployment forces pnpm install and may compile better-sqlite3: {path}")
            if re.search(r"Invoke-Pnpm\s+rebuild\b[^\r\n]*\bbetter-sqlite3\b", content, re.IGNORECASE):
                failures.append(f"Windows deployment rebuilds bundled better-sqlite3 from source: {path}")

        workspace_name = f"{PREFIX}pnpm-workspace.yaml"
        if workspace_name in names:
            workspace = archive.read(workspace_name).decode("utf-8", errors="replace")
            ignored = re.search(
                r"(?m)^ignoredBuiltDependencies:\s*\r?\n(?P<body>(?:[ \t]+-[^\r\n]*\r?\n)*)",
                workspace,
            )
            approved = re.search(
                r"(?m)^onlyBuiltDependencies:\s*\r?\n(?P<body>(?:[ \t]+-[^\r\n]*\r?\n)*)",
                workspace,
            )
            if not ignored or not re.search(r"(?m)^\s*-\s*['\"]?better-sqlite3['\"]?\s*$", ignored.group("body")):
                failures.append("pnpm workspace does not explicitly ignore better-sqlite3 build scripts")
            if approved and re.search(r"(?m)^\s*-\s*['\"]?better-sqlite3['\"]?\s*$", approved.group("body")):
                failures.append("pnpm workspace both ignores and approves better-sqlite3 build scripts")

        marker_name = f"{PREFIX}ryze-source-revision.txt"
        if marker_name in names and archive.read(marker_name) != f"{revision}\n".encode("ascii"):
            failures.append("source revision marker does not match requested Git revision")

        for name in names:
            for pattern, label in FORBIDDEN:
                if re.search(pattern, name, re.IGNORECASE):
                    failures.append(f"forbidden {label}: {name}")

        seen: dict[str, str] = {}
        for name in files:
            key = name.lower()
            if key in seen:
                failures.append(f"case-insensitive collision: {seen[key]} vs {name}")
            seen[key] = name

        for name in names:
            relative = name[len(PREFIX):] if name.startswith(PREFIX) else name
            if re.search(r'[<>:"|?*\x00-\x1f]', relative):
                failures.append(f"windows-invalid character: {name}")
            for part in relative.split("/"):
                if part.rstrip(" .") != part:
                    failures.append(f"windows trailing dot or space: {name}")
                if RESERVED.match(part):
                    failures.append(f"windows reserved name: {name}")

        manifest_name = f"{PREFIX}scripts/windows/restore-deployment-manifest.json"
        manifest = json.loads(archive.read(manifest_name))
        critical = []
        for entry in manifest["criticalFiles"]:
            entry_name = f"{PREFIX}{entry['path']}"
            try:
                digest = hashlib.sha256(archive.read(entry_name)).hexdigest().upper()
            except KeyError:
                failures.append(f"critical file missing from package: {entry['path']}")
                continue
            expected = entry["sha256"].upper()
            critical.append({"path": entry["path"], "sha256": digest, "matches": digest == expected})
            if digest != expected:
                failures.append(f"critical manifest mismatch for {entry['path']}: expected {expected}, packaged {digest}")

        scripts = [name for name in files if name.lower().endswith((".ps1", ".cmd"))]
        for name in scripts:
            data = archive.read(name)
            if name.lower().endswith(".ps1") and any(byte > 0x7F for byte in data):
                failures.append(f"PowerShell source is not ASCII-only and may misparse under Windows PowerShell 5.1: {name}")
            if b"\r\n" not in data or b"\n" in data.replace(b"\r\n", b"") or b"\r" in data.replace(b"\r\n", b""):
                failures.append(f"Windows script does not use consistent CRLF line endings: {name}")

    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    size = output.stat().st_size
    report = {
        "revision": revision,
        "output": str(output),
        "sha256": digest,
        "bytes": size,
        "files": len(files),
        "criticalFiles": critical,
        "requiredFilesChecked": len(REQUIRED_FILES),
        "windowsScriptsChecked": len(scripts),
        "evidenceClass": "repository-package-audit-not-windows-installation",
        "failures": failures,
    }
    print(json.dumps(report, indent=2))
    if failures:
        output.unlink(missing_ok=True)
        print("Package rejected; no ZIP was delivered.", file=sys.stderr)
        return 1
    print(f"Package verified: {output.name} ({len(files)} files, sha256 {digest})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
