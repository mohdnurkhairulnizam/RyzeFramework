# RyzeFramework Windows owner live-test guide — `e76fcb992777330d615108851606c662c871e267`

This package is a source update for an existing RyzeFramework Windows x64 installation. It is not a first-time installer. Do not run it on the HP laptop until a private backup is complete. The AI did not execute the updater on the owner device.

## Package identity

- Revision: `e76fcb992777330d615108851606c662c871e267`
- Package: `RyzeFramework-Windows-x64-UpdatePackage-e76fcb9.zip`
- SHA-256: `360c1de45474e5492da6868a003ea08bcc47e9f4a0d89362aa285a664df0b386`
- Contents: 660 files; root updater: `Update-Ryze.cmd`
- No `.env`, SQLite database, WAL/SHM, logs, `data/`, dependency tree, or nested ZIP is included.

## Backup and recovery

1. Stop Ryze, OpenCode, the Telegram worker, timers, and watchdog processes.
2. Copy the complete existing Ryze data directory and installation directory to a private backup location. Preserve `.env`, the SQLite database plus `-wal`/`-shm` files if present, generated OpenCode configuration, logs, and the current revision marker.
3. Record the backup path and timestamp. Do not upload the backup or paste credentials into Telegram.
4. Extract the package to a temporary directory, inspect the file listing, and run `Update-Ryze.cmd` from the extracted package root as the current Windows user. Do not use an administrator shell unless the existing installation requires it.
5. If the update fails, stop Ryze and use the package's restore flow only after verifying the backup. If the installation cannot start, restore the backed-up installation/data and retain the updater output and logs for diagnosis. Never delete the only copy of the database or `.env`.

## Post-update checks

1. Confirm `ryze-source-revision.txt` contains exactly the revision above.
2. Restart Ryze and OpenCode. Confirm `opencode.json` is regenerated with the deny-all policy followed by explicit allow rules. Confirm the generated plugin contains the browser and account tool declarations.
3. In the owner private Telegram chat, send: `Are you aware what you can do? Is there any upgrade? Since last you online?` The reply must be a fresh capability report, not only “Let me check…”. The activity should show a structured capability inspection and a completed response. The OpenCode adapter now skips intermediate `finish: tool-calls` preambles.
4. Send `/browser status` and `/browser sessions`. Missing `RYZE_BROWSER_ALLOWED_ORIGINS` must fail closed; configure only the exact HTTPS origins intended for testing.
5. With a test public HTTPS origin configured, test browser status, session open, tabs, page read, and prepare-action. Click, keypress, upload, form submit, and download actions must remain owner-confirmed and origin-allowlisted.
6. Test `/account help` and `/account status`. Do not send credentials through Telegram. For a prepared write action, use `/account request <actionId>`, review `/account pending`, then explicitly approve or deny with the returned approval id. Replays and wrong-owner/wrong-digest approvals must fail closed.
7. Ask a normal non-capability question and confirm it is not routed to the deterministic capability answer path.
8. Exercise the existing owner-approved memory write/read-back smoke test and confirm duplicate decisions do not create a second canonical row.

## Expected fail-closed outcomes

- Researcher execution on Windows remains blocked until a genuine non-Node OS network boundary or provider-allowlisted broker is available. The hosted Windows tests prove the fail-closed decision; they are not owner-laptop acceptance.
- Executable skill staging remains blocked without independently verified descendant-enforced sandboxing. Declarative skills remain separate.
- External consultation requires the exact owner-configured HTTPS endpoint, origin, consultant identity, token, durable state, and independent verifier. No provider credentials are included in the package.
- GitHub, Google, and SMTP integrations require owner-local registration and encrypted vault configuration. Hermetic tests did not contact real providers or a mailbox.
- Desktop OS automation is not implemented. Interactive Chromium control is governed separately from desktop control.

## Evidence collection

Save the updater output, revision marker, OpenCode logs, Telegram task/activity export, and sanitized test timestamps. Do not include gateway keys, OAuth secrets, refresh tokens, passwords, message bodies containing credentials, or the private database in a bug report. Owner physical-device acceptance remains pending until these checks are completed.
