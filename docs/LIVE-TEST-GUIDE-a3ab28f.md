# RyzeFramework Windows owner-test guide — `a3ab28fc2d0d0b6c2cecb69c7334370a06ea5e0e`

This is a source-update ZIP for an existing RyzeFramework installation, not a first-time installer. The package was produced from the pushed Git revision with the repository package builder. The AI has not installed or executed it on the owner's Windows device. Do not update before making and verifying a private backup.

## Package identity

- Source revision: `a3ab28fc2d0d0b6c2cecb69c7334370a06ea5e0e` on `WS2`.
- Package: [`RyzeFramework-Windows-x64-UpdatePackage-a3ab28f.zip`](../release/a3ab28f/RyzeFramework-Windows-x64-UpdatePackage-a3ab28f.zip)
- SHA-256: `ee689ce26c1dce4a84356005bfb30f77004c65325ef73cfc929a32725758b390`
- Size: 9,432,919 bytes; package audit reports 743 files; the embedded revision marker is exactly the source revision above.
- Package audit passed with no failures; ZIP integrity and both pinned restore-file hashes passed. The archive excludes private runtime state and is not an installer.
- Sidecars: [SHA-256](../release/a3ab28f/RyzeFramework-Windows-x64-UpdatePackage-a3ab28f-SHA256.txt) and [file listing](../release/a3ab28f/RyzeFramework-Windows-x64-UpdatePackage-a3ab28f-file-listing.txt).
- Sandbox validation for this source revision passed Vitest 140 files / 832 tests (6 files / 18 tests skipped), TypeScript check, Python worker tests 26/26, and local production build. No hosted Windows workflow result or owner-device result is claimed by this package record.

## Update and verify the running revision

1. Stop Ryze, OpenCode, Telegram worker, timers, and watchdog. Create and verify a private backup of the installation and data, including `.env`, SQLite plus WAL/SHM, generated OpenCode configuration, logs, and revision marker. Keep secrets and database files private.
2. Verify the ZIP SHA-256 against the value above. Extract it into a temporary directory and run `Update-Ryze.cmd` from the extracted root as the normal Windows user; do not run from inside the installed folder.
3. Confirm `ryze-source-revision.txt` in the installed directory reads exactly `a3ab28fc2d0d0b6c2cecb69c7334370a06ea5e0e`. Confirm the active server process started after the update and that no old server/worker process is still serving requests.
4. Restart Ryze and the Telegram worker. First run harmless capability inspection and record the revision and safe status labels only; do not copy credentials, raw provider bodies, personal payloads, or database contents into shared evidence.

If the update or revision check fails, stop the services, retain sanitized updater diagnostics, and restore only from the verified private backup using the documented restore process. Do not continue testing a mixed old/new server-worker installation.

## Timer routing and runner checks

Use the owner-private chat and only disposable reminders to yourself. Keep the conversation/task IDs private in any report.

- `say hello after 1min` and `remind me to say hello in 1min` should each create one timer, not invoke ordinary chat, and later deliver the reminder to the originating private chat.
- A supported negative/boundary check such as `remind me in 31 days to check this` must not create a timer; the bot should clarify rather than claim it scheduled the request. Delays over 30 days are beyond the runner limit.
- In capability inspection, verify application-native wake-loop status and the separate Telegram timer-runner health entry are reported independently. The runner health endpoint discloses only its fixed service identity and health state.
- For live delivery evidence, record whether the newly scheduled timer expired, Telegram accepted delivery, Ryze received acknowledgement, and any retry after a controlled transient failure. Do not use an old failed timer as proof of retry behavior; use a fresh disposable timer. Do not induce production outages or edit Telegram roles/settings for this test.

These are owner-device acceptance steps, not evidence already observed by the AI.

## Provider and planner checks

Capability health is discovery evidence only. A healthy `/models` catalog does not prove inference, selected-model availability, quota, valid planning, or successful verification.

If the intended provider is already configured, submit one harmless multi-step request that reads only public project files, for example: “Read the project README and package manifest, list the runtime and test commands, then verify each command name against the files you read; do not modify files or run commands.” Check that Ryze produced a durable bounded contract, NerdAgent/OpenCode dispatched it, structured evidence was captured, and Ryze either verified the criteria or reported the exact limitation without claiming success. Record provider identity/status without endpoint URLs, model-response bodies, credentials, or private prompts. If no provider is configured or the request fails, report `needs_setup`/the sanitized error; do not paste or send keys to the AI.

This project slice still does not unify the Ryze planner provider selector with the separate NerdAgent/OpenCode FreeLLMAPI profile. Do not treat a configured planner provider as evidence that the executor provider is configured or healthy.

## Separate WS2 Hyper-V/containment gate

The timer/provider checks do not close executable-skill containment. Follow the current [dedicated Hyper-V VM owner runbook](ws2-owner-runbook-hyperv-vm-worker.md) independently. It requires the real owner device or a self-hosted nested-virtualization host, pinned VM/Node/worker identities, the non-admin guest, no attached guest NIC, all independent boundary observations, cancellation-tree proof, and the Windows executable-skill lifecycle tests. A hosted runner that reports `blocked`, Linux lifecycle tests, or owner-authorized direct-host execution do not substitute for enforced Hyper-V evidence. Never enable a guest network adapter or weaken fail-closed behavior to obtain a pass.

## Other open gates and evidence limits

Interactive Browser Use still needs an exact-route native-tool acceptance, and owner-configured account/OAuth/service gates remain separate. Hyper-V containment, process-tree termination, safe executable-skill activation under that boundary, remote inference, provider unification, bounded correction/recovery, and other ledger-listed acceptance work remain open. Stage 3 and WS2 are **INCOMPLETE**.

For owner evidence, share only revision, result category, test counts, and sanitized status. Do not include secrets, private chat content, attachment contents, raw model responses, or personal account data. The authoritative open-gate status remains in [`stage-3-continuation-ledger.md`](stage-3-continuation-ledger.md).
