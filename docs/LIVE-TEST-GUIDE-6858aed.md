# RyzeFramework Windows owner-test guide — `6858aed12c5c56148e3954254cd50a67951a7c21`

This is a source-update ZIP for an existing RyzeFramework installation, not a first-time installer. It was produced from the pushed Git revision with the repository package builder. The AI has not installed or executed it on the owner's Windows device. Do not update before making and verifying a private backup.

## Package identity

- Source revision: `6858aed12c5c56148e3954254cd50a67951a7c21` on `WS2`.
- Package: [`RyzeFramework-Windows-x64-UpdatePackage-6858aed.zip`](../release/6858aed/RyzeFramework-Windows-x64-UpdatePackage-6858aed.zip)
- SHA-256: `4b0ea9f76827c3c909a5a0978782d41d176c185421ec8e38a459bd1e2476542b`
- Size: 9,472,370 bytes; package audit reports 753 files; the embedded revision marker exactly matches the source revision above.
- Package audit passed with no failures; ZIP integrity and both pinned restore-file hashes passed. The archive excludes private runtime state and is not an installer.
- Sidecars: [SHA-256](../release/6858aed/RyzeFramework-Windows-x64-UpdatePackage-6858aed-SHA256.txt) and [file listing](../release/6858aed/RyzeFramework-Windows-x64-UpdatePackage-6858aed-file-listing.txt).
- Sandbox validation for this source revision passed Vitest 141 files / 840 tests (6 files / 18 tests skipped) and TypeScript check. No hosted Windows workflow or owner-device result is claimed here.

## Update and verify the running revision

1. Stop Ryze, OpenCode, Telegram worker, timers, and watchdog. Create and verify a private backup of the installation and data, including `.env`, SQLite plus WAL/SHM, generated OpenCode configuration, logs, and revision marker. Keep secrets and database files private.
2. Verify the ZIP SHA-256 against the value above. Extract it into a temporary directory and run `Update-Ryze.cmd` from the extracted root as the normal Windows user; do not run from inside the installed folder.
3. This revision no longer requires you to install `uv`/`uvx` separately. If `uvx` is unavailable, the updater automatically installs the repository-pinned Playwright package into Browser Use's isolated Python environment and downloads local Chromium. Internet access is still required.
4. Confirm the updater reports success and `ryze-source-revision.txt` in the installed directory reads exactly `6858aed12c5c56148e3954254cd50a67951a7c21`. Confirm the active server process started after the update and that no old server/worker process is still serving requests.
5. Restart Ryze and the Telegram worker. First run harmless capability inspection and record the revision and safe status labels only; do not copy credentials, raw provider bodies, personal payloads, or database contents into shared evidence.

If the update or revision check fails, stop the services, retain sanitized updater diagnostics, and restore only from the verified private backup using the documented restore process. Do not continue testing a mixed old/new server-worker installation.

## Timer routing and runner checks

Use the owner-private chat and only disposable reminders to yourself. Keep conversation/task IDs private in any report.

- `say hello after 1min` and `remind me to say hello in 1min` should each create one timer, not invoke ordinary chat, and later deliver the reminder to the originating private chat.
- A negative/boundary check such as `remind me in 31 days to check this` must not create a timer; the bot should clarify rather than claim it scheduled the request. Delays over 30 days exceed the runner limit.
- In capability inspection, verify application-native wake-loop status and the separate Telegram timer-runner health entry are reported independently. The runner health endpoint discloses only its fixed service identity and health state.
- For live delivery evidence, record whether a fresh timer expired, Telegram accepted delivery, Ryze received acknowledgement, and any retry after a controlled transient failure. Do not use an old failed timer as proof of retry behavior; use a fresh disposable timer. Do not induce production outages or edit Telegram roles/settings.

These are owner-device acceptance steps, not evidence already observed by the AI.

## Provider and planner/verifier checks

Capability health is discovery evidence only. A healthy `/models` catalog does not prove inference, selected-model availability, quota, valid planning, or successful verification.

If the intended provider is already configured, submit one harmless multi-step request that reads only public project files, for example: “Read the project README and package manifest, list the runtime and test commands, then verify each command name against the files you read; do not modify files or run commands.” Check that Ryze produced a durable bounded contract, NerdAgent/OpenCode dispatched it, structured evidence was captured, and Ryze either verified the criteria or reported the exact limitation without claiming success. Record provider identity/status without endpoint URLs, response bodies, credentials, or private prompts. If no provider is configured or the request fails, report `needs_setup`/the sanitized error; do not paste or send keys to the AI.

Planner output gets at most one correction before dispatch, and only for malformed JSON/schema-invalid plans; the same provider and bounded request are reused with schema issue codes only. Verifier returned text gets at most one separate correction against the same original criteria and correlated evidence, again using only deterministic issue codes. Provider/transport failures are not retried, a valid incomplete/rejected verification remains final, and neither correction resends executor work. These are response-format safeguards, not general execution recovery.

The Ryze planner provider selector remains separate from the NerdAgent/OpenCode FreeLLMAPI profile. A configured planner provider is not evidence that the executor provider is configured or healthy; repository checks also cannot establish which upstream model the provider's `auto` route selected.

## Separate WS2 Hyper-V/containment gate

Timer/provider checks do not close executable-skill containment. Follow the current [dedicated Hyper-V VM owner runbook](ws2-owner-runbook-hyperv-vm-worker.md) independently. It requires the real owner device or a self-hosted nested-virtualization host, pinned VM/Node/worker identities, the non-admin guest, no attached guest NIC, independent boundary observations, cancellation-tree proof, and Windows executable-skill lifecycle tests. A hosted runner that reports `blocked`, Linux lifecycle tests, or owner-authorized direct-host execution do not substitute for enforced Hyper-V evidence. Never enable a guest network adapter or weaken fail-closed behavior to obtain a pass.

## Other open gates and evidence limits

Interactive Browser Use still needs exact-route native-tool acceptance, and owner-configured account/OAuth/service gates remain separate. Bounded **execution** correction/recovery, OpenCode provider unification, remote inference, Windows owner acceptance, Hyper-V/OS containment, process-tree termination, safe executable-skill activation under that boundary, and other ledger-listed acceptance work remain open. Stage 3 and WS2 are **INCOMPLETE**.

For owner evidence, share only revision, result category, test counts, and sanitized status. Do not include secrets, private chat content, attachment contents, raw model responses, or personal account data. The authoritative open-gate status remains in [`stage-3-continuation-ledger.md`](stage-3-continuation-ledger.md).
