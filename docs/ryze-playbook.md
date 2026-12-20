# RyzeFramework playbook

**Applies to:** `main` (current source build)

This guide covers the local Windows dashboard, configuration, Telegram account bridge, and the owner-controlled Skills & catalogs workflow. Keep Ryze on localhost; do not expose its dashboard or worker API to your network.

## 1. Install, update, start, and stop

### Install or update

For a new installation, extract the Windows package and run `Install-Ryze.cmd`. Follow the prompts to set the local owner password. Start Ryze with `Start-Ryze.cmd`, then open `http://127.0.0.1:3777/`.

For an existing installation, keep its data in place:

1. Stop Telegram receiving with **Stop worker** in Settings if it is running.
2. Run `Stop-Ryze.cmd` from the installed folder.
3. Make a private backup with `Backup-Ryze.cmd` or **Create private backup** in Settings.
4. Extract the new package to a temporary folder and run `Update-Ryze.cmd` from that folder.
5. Start the installed copy with `Start-Ryze.cmd` and sign in with the existing owner password.

The updater preserves the database, `.env`, files, logs, and Telegram worker session. Do not delete or replace the SQLite database to fix a startup failure.

### Start and stop

Run `Start-Ryze.cmd` to start Ryze and open the local dashboard. Run `Stop-Ryze.cmd` for a full shutdown. Use **Pause** or **Resume** in the Telegram settings when you want Ryze running but Telegram intake temporarily paused.

## 2. Configure chat and provider settings

Open **Settings** in the dashboard.

The **Sandbox provider profile** controls the safe local demo settings. **Demo engine** permits only the listed safe workflows. The Ryze and Nerd display-model fields are labels; they do not select the live FreeLLMAPI model.

If you use the bundled local gateway, first configure upstream provider keys in the **FreeLLMAPI Dashboard** button. Then, under **OpenCode + FreeLLMAPI**, add the gateway profile used by this Ryze installation:

1. Enter a profile name.
2. Enter the OpenAI-compatible gateway base URL, including `/v1` when required by that gateway.
3. Enter a model ID, or leave it blank for automatic selection if the gateway supports it.
4. Enter the gateway API key and choose **Save and use profile**.
5. Restart Ryze so OpenCode reloads the selected profile.

Use **Use** to switch to a saved profile. **Remove** deletes a stored profile. Ryze displays only a masked key and encrypts the credential at rest. An encrypted profile export requires a passphrase of at least 12 characters. This is separate from upstream provider keys managed inside FreeLLMAPI.

The dashboard status checks whether the gateway's `/models` endpoint responds; it does not test an inference request. Send a harmless prompt in the workspace to verify a model reply. Do not paste `.env`, API keys, login codes, recovery codes, or backup files into support messages.

## 3. Connect Telegram and set sender permissions

Open **Settings → Telegram account bridge**.

### Connect the Telegram account

1. Enter the Telegram API ID, API hash, and phone number, then choose **Prepare Telegram**.
2. Choose **Start login** and enter the login code. Enter the two-step password only if Telegram requests it.
3. After the bridge reports authorization, choose **Start receiving**.
4. Use **Pause**, **Resume**, or **Stop worker** to control message intake.

No separate Telegram configuration script is needed for a new installation. The one-time login and worker configuration are managed in this dashboard. Start receiving saves the startup preference; the authorized session and worker files remain local.

The Telegram account must already be a member of any group where you want Ryze to respond. No approved-group list or per-group setup is required. Ryze responds when the configured admin or a sub-admin mentions it or replies to one of its messages.

### Set the owner and sub-admin identities

Set the permanent admin identity to the owner's numeric Telegram user ID or exact `@username`. Add sub-admins by numeric Telegram user ID (recommended) or exact `@username`, then choose one role. Numeric IDs remain stable if a Telegram username changes.

- **Chat only:** text chat; no file features, timers, or operations status.
- **Assistant:** chat, same-chat private file features, and explicit timer commands.
- **Operations:** Assistant features plus read-only `/status` and `/health`.

Sub-admins use separate sessions. They cannot change Settings, manage workers, use owner memory, or administer skills and catalogs. A role change, removal, or re-addition invalidates prior access for that membership.

Other private-chat senders are ignored unless they send the exact temporary recovery code. A valid one-time code grants temporary access for one hour. Never use a recovery code in a group; group messages matching a recovery code are not sent to the assistant.

### Use Ryze in groups

In any group where the connected Telegram account is a member, the permanent admin or an active sub-admin can address Ryze by mentioning the account or replying to a message from it. Ryze ignores other group messages and messages from unauthorized senders. The message and reply stay bound to that group, and each group gets a separate Ryze session.

No extra group approval is required. Mentioning Ryze does not grant sender permission; the sender must still be the configured admin or an active sub-admin.

Group chat supports ordinary text requests and explicit timer commands for roles with timer access. File intake and file actions, recovery-code use, owner memory and teaching, continuation/resume, and catalog administration stay in private chat. Broadcasts and proactive messages are not enabled.

## 4. Browse and activate skills and catalogs

Open **Skills & catalogs** from the dashboard navigation. Only the owner can manage catalog proposals and the skill tree.

### Browse the catalogs

1. Choose **/catalog_ECC** or **/catalog_Public**.
2. Search by name, purpose, or category. Use the category filter and page controls to narrow the list.
3. Select an item and review its purpose, source, compatibility, dependencies, requested permissions, network requirement, source version, and source hash.

Catalog browsing is read-only. ECC and Public entries are metadata and documentation; browsing an entry does not install it or grant it tools, network access, or code execution. Public API entries are informational and cannot call an API by themselves.

### Prepare, review, approve, and activate a skill

For an eligible declarative item, use this sequence:

1. Choose **Prepare immutable draft for review**.
2. In **Review & approval**, read the exact proposed guidance. Check the permissions, dependencies, compatibility, source snapshot, and content hash.
3. Choose **Run static validation**. Resolve any validation problem by selecting a different entry; do not bypass failed checks.
4. When the revision is **validated**, choose **Approve exact revision** and confirm the revision and hash.
5. When it is **approved** and marked **declarative**, choose **Activate approved guidance** and confirm.

Approval and activation are separate actions. Activating declarative guidance adds that reviewed guidance to Ryze's prompts; it does not run downloaded code or give Ryze arbitrary network access. Entries marked **catalog only** are informational and cannot be activated as standalone skills. An API or other executable capability needs a separate fixed adapter implementation and review.

### Maintain the skill tree

The **/skill_tree** section shows stored revisions and their status. Use **Inspect** to review a revision and **History** to see lifecycle events. Use **Disable** to stop active guidance from being included in prompts. To restore an earlier monitored version, open History, select a known-good monitored revision, and choose **Rollback to selected version**. The prior revisions and audit history are retained.

In an authorized owner private Telegram chat, these commands can inspect catalog and skill-tree metadata:

```text
/catalog_ECC
/catalog_ECC search <words>
/catalog_Public
/catalog_Public search <words>
/catalog_item <item-id>
/skill_tree
/skill_tree inspect <skill-id>
/skill_tree history <skill-id>
/skill_tree rollback <skill-id> to <revision>
/skill_tree disable <skill-id>
```

Use the dashboard for proposal review, validation, approval, and activation. Catalog administration commands do not work in group chats or for sub-admins.

## 5. Files, memory, and everyday tasks

Use **Workspace** for ordinary prompts and task history. A completed task means the bounded local workflow completed; it does not prove an external action occurred.

Use **Memory vault** to inspect and manage memory. Owner memory and conversational teaching are private to the owner; they are not available from group messages or sub-admin sessions.

Use **File manifest** to review stored files and delete an active file earlier than its retention date. Telegram file intake is private-chat-only. Intake is limited to 5 MiB and supported types: TXT, Markdown, CSV, JSON, PDF, DOCX, PNG, and JPEG. Content analysis is limited to UTF-8 TXT, Markdown, CSV, and JSON files up to 64 KiB, and only when explicitly requested. Telegram file delivery remains bound to the originating private chat.

Ryze expires active uploaded and generated files after 30 days. Deleting an active file does not erase older backups, task logs, or copies already delivered to Telegram.

Timers require explicit commands, for example:

```text
/timer in 10s | Follow up
/timer at 5:30pm | Check the result
/timer list
/timer cancel TIMER_ID
```

The owner can also set a reminder in plain language. For example, `set reminder for me for 5min` schedules a generic reminder that says “This is your reminder.” A request such as `remind me in 10 minutes to check the report` schedules the supplied reminder text. If you do not include reminder text, Ryze uses the generic reminder message.

The owner and Assistant/Operations sub-admins can use timers in private chats or addressed groups. Timer acceptance by Ryze is not proof that Telegram delivered the later message.

## 6. Backups and restore

**Create private backup** in Settings or `Backup-Ryze.cmd` creates a local recovery copy. Treat it as sensitive because it may include configuration, Telegram worker/session material, task data, and files. Store it privately.

To restore through the dashboard, select a backup and choose **Restore selected backup**. Ryze queues the restore for the next startup and preserves the current database, files, configuration, and Telegram session first. Stop Ryze and start it again to apply the queued restore. Verify sign-in, sessions, files, and settings before removing the protected pre-restore copy.

**Export portable JSON** is not a full backup. It contains selected database metadata and settings but excludes file bytes and credentials.

## 7. Troubleshooting

### Ryze does not start

Read the PowerShell error and `%LOCALAPPDATA%\RyzeFramework\logs\server-error.log`. Preserve the database and configuration. If the error concerns a migration, stop retrying older packages; install the latest package with `Update-Ryze.cmd` and let its startup migration run. Do not delete or edit the SQLite database manually.

### Dashboard does not open

Check the launcher console and server log. Confirm the local dashboard address is `http://127.0.0.1:3777/` and the installed `dist\index.js` exists. Do not expose the dashboard port to the network.

### FreeLLMAPI is unavailable

Check the status shown under **OpenCode + FreeLLMAPI**. Confirm the gateway is running, the base URL is correct, and the saved key is current. Use the FreeLLMAPI dashboard to manage upstream provider keys. Restart Ryze after changing the selected profile. Keep keys out of logs and support messages.

### Telegram does not reply

Confirm the bridge is authorized and receiving is started, not paused. In private chat, confirm the sender is the owner admin or an active sub-admin. In a group, confirm the connected account is a member, the sender is authorized, and the message mentions or replies to Ryze. Check the Telegram channel log in Settings for ignored, queued, or failed events.

### Database or access error

Stop Ryze and preserve the entire `%LOCALAPPDATA%\RyzeFramework` data folder. Do not delete the database or WAL files. For Windows access-control issues, follow the targeted repair instructions in [`windows-installation.md`](./windows-installation.md).

## 8. Current feature limits

Ryze does not provide arbitrary shell execution, general-purpose computer control, proactive Telegram messaging, broadcasts, or automatic deployment of catalog code. Public API catalog entries do not call external APIs. Skill activation is limited to approved declarative guidance. Fixed adapters require their own implementation and review.

The local Windows package is a source-update package, not a signed MSI. Local code tests and package audits do not replace testing on the target Windows computer.
