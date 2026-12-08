# Telegram user-account integration

RyzeFramework’s Telegram interface uses the user-account pattern from the connected **ryzetel** repository. It does **not** use a Telegram bot token or bot webhook.

**Current package boundary:** the local Windows dashboard includes a Telegram setup wizard for protected local credentials, Telethon login, and worker start/pause/resume/stop. Group intake needs no per-group approval record: Ryze processes a group message only when the connected account is a member, the permanent admin or active sub-admin sent it, and the message mentions or replies to Ryze. Private-chat file intake and same-chat handling remain separate from the group text path. The worker and server API require sender identity authorization and bind replies to the originating chat.

## Architecture

```text
Owner Android Telegram account
        ↕
Local Python worker using Telethon
        ↕  authenticated worker API
RyzeFramework dashboard / execution engine
```

The local worker is the only component that may access Telegram API credentials and Telethon `.session` files. The local dashboard receives sanitized health and activity data, not Telegram secrets or raw Telegram objects.

The worker forwards private-chat text and file metadata for sender authorization by Ryze. It also listens in groups where the connected Telegram account is a member. A group message is forwarded only when the account is mentioned or the message replies to one of its messages. The server then accepts it only from the permanent admin or an active sub-admin. Group membership and mentioning Ryze do not authorize an otherwise unknown sender. In a private chat, a valid one-time recovery code can grant one-hour temporary access. Recovery codes are never accepted in groups.

Group context is isolated to the originating group. Files, owner-private memory and teaching, continuation/resume, and catalog administration remain private-chat-only. Timers can be used by the owner and Assistant/Operations sub-admins in addressed groups. Replies are bound to the exact originating chat; broadcasts and proactive group messages are not enabled.

## Login flow

1. The owner starts account setup from an authenticated dashboard.
2. The dashboard-controlled Python subprocess opens a stable per-account `TelegramClient` session.
3. If the session is not already authorized, the subprocess requests a Telegram phone code.
4. The owner supplies the code through the setup flow.
5. If Telegram requests two-step verification, the subprocess requests the password and handles `SessionPasswordNeededError`; the dashboard supplies the value through a transient input field.
6. The subprocess verifies `is_user_authorized()` before reporting success.
7. The subprocess disconnects; later worker starts connect to the existing local session and refuse to operate if authorization is absent. Dashboard disconnect removes the protected local session before an account replacement.

Phone values shown to the dashboard must be masked. API hashes, codes, passwords, session paths, session bytes and raw credentials must never be returned through the dashboard API, logs, exports or worker telemetry.

## Worker contract

The worker-to-dashboard API should be limited to:

- Sanitized heartbeat and online/offline status.
- Approved commands such as `pause`, `resume`, `reload_config` and `request_status`.
- Command acknowledgements.
- Sanitized activity and error events.
- Validated configuration retrieval.
- Authenticated raw-binary file intake with bounded size/type and private-chat source metadata.
- Command-bound binary file download for a validated `send_file` command; no arbitrary path or destination field.

The worker must reject unknown commands and must never interpret a command payload as shell, Python, filesystem or Telegram execution content. Requests use a separate worker bearer token, distinct from Telegram credentials.

## Operational safeguards

- Use a process-wide lock so two workers cannot open the same Telethon SQLite session concurrently.
- Keep session files on the owner-controlled computer, outside Git, exports and portable packages unless an explicit encrypted migration design is approved.
- No manual owner approval is required for the approved same-chat reply scope.
- Check pause/stop state, sender/chat/task/message eligibility, and durable reply records immediately before every outbound message.
- For file transfer, validate actual bytes, MIME type, size, SHA-256, originating chat/sender, and exact Telegram acknowledgement; do not replay an uncertain send after restart.
- Apply bounded retry and backoff only to transient worker/API failures.
- Keep file bytes, authorization headers, credentials, recovery codes, and session material out of operational logs. Inbound prompt text and model answers may be retained in Telegram/task logs; treat them as personal data and follow the documented retention policy.
- Preserve diagnostic logs and a last-known-good worker revision before deployment changes.

## Current status

The current worker package and worker API implement authorized private-chat handling and addressed group text handling. The server checks that each group message is addressed to Ryze and sent by the configured admin or an active sub-admin. Each group has a separate Ryze session, while file operations and catalog administration remain private-chat-only.

## Bounded Telegram file receipt, analysis, and delivery

- Intake is limited to an authorized private chat (`chatId` must equal `senderId`) and a 5 MiB maximum. The allowlist is TXT, Markdown, CSV, JSON, PDF, DOCX, PNG, and JPEG. The worker and server check size/type and actual bytes; the filename is sanitized and the Telegram message ID is numeric. SQLite metadata binds each file to its owner, source chat, sender, and message.
- Semantic analysis is narrower: UTF-8 TXT, Markdown, CSV, or JSON, up to 64 KiB. It runs only when the authorized user explicitly asks about the file. Content is wrapped as untrusted data for the existing chat-only OpenCode/FreeLLMAPI route; OpenCode tools remain deny-all. The content is not copied into Ryze task logs, but the user's prompt and the model answer may be retained. The configured provider receives the file content for that requested analysis.
- A received file can be returned only to its originating authorized private chat, using an opaque owner-scoped file ID and a `send_file` command. The worker downloads only after command acknowledgement, validates file ID/name/MIME/size/SHA-256, checks pause state again, and validates the returned Telegram chat/file/message details before reporting success. Generated Markdown artifacts from eligible Telegram tasks are likewise source-bound for same-chat delivery.
- Repeated or uncertain sends fail closed. If a worker restarts after acknowledging a send command but before its final result is known, the worker reports uncertainty/failure rather than automatically resending a possible duplicate.
- There is no separate analysis-age window. Authorized dashboard and Telegram prompts can analyze retained readable files through the same owner-scoped conversation path. The separate 30-day local retention policy still governs file availability and deletion; avoid sensitive uploads and use the File Manifest for earlier deletion when needed.
- Run the repository test suite and worker tests for the exact package before distribution. Target-Windows behavior must be checked on the installed build.

## Protected backup boundary

The dashboard private backup and Windows ZIP backup now include the Telegram worker's protected `worker.env` and Telethon `data\ryze-user.session` files when present. They exclude the worker `.venv` and do not expose these files through ordinary exports or dashboard telemetry. A restore preserves the current worker configuration/session first, then restores the selected copies without replacing `.venv`. Treat the backup as equivalent to a Telegram login credential: keep it private and never paste or upload it.

## Autonomous same-chat replies

The current implementation removes manual per-message approval for the already-authorized bounded scope. After an authorized private-chat or addressed-group message creates a Ryze task, the server may queue text only to its exact originating chat. An explicitly requested file send remains bound to its originating authorized private chat. The worker and server validate identifiers, content hashes, and Telegram acknowledgement fields, check pause/online state, and avoid replaying completed or uncertain sends. Unauthorized senders, unaddressed group messages, broadcasts, proactive messages, and unrelated automation remain outside this capability.
