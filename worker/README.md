# RyzeFramework Telegram user-account worker

This optional package connects an owner-authorised Telegram **user account** to a local RyzeFramework worker API. It uses Telethon, not a bot token or webhook. On Windows, use the Ryze dashboard to prepare configuration, complete the one-time interactive login, and enable receiving. Secrets and the session remain in protected local paths.

## Local-only secrets

Provide these values to the worker process through an owner-controlled secret store or secure launcher. The Python worker reads process environment variables; it does not load `.env` files itself. Never commit credentials, paste them into source code, or include them in dashboard responses or portable exports.

```text
RYZE_API_BASE_URL=https://your-ryze-host.example
RYZE_WORKER_TOKEN=<server-issued worker token>
RYZE_WORKER_ID=primary
TELEGRAM_API_ID=<Telegram application ID>
TELEGRAM_API_HASH=<Telegram application hash>
TELEGRAM_PHONE=+60123456789
TELEGRAM_SESSION_PATH=./data/ryze-user
```

For a fresh local Ryze install, the installer creates a separate random `RYZE_WORKER_TOKEN` in the protected application `.env`. The Ryze Settings dashboard provisions the protected worker environment and prompts for Telegram API ID, API hash, phone, and interactive login. The token is not the owner password and must not be pasted into chat. The standalone PowerShell helper remains a recovery path for diagnosed legacy installations, not the fresh-install flow.

The connected account supports authorized private chats and group listening windows. The configured admin or sub-admin may address Ryze by mentioning it or replying to one of its messages in a group where the account is a member; that mention starts a durable group-specific listening activation prompt. During a selected listening window, ordinary unmentioned group messages are forwarded to the server and may receive replies; inactive groups remain ignored by the server. In private chat, the permanent admin sender is allowed; a sender that supplies the exact recovery code is allowed for one hour; every other sender is ignored. Files from unauthorized senders are not stored by the server.

## Install and authorize

For a fresh Windows installation, use **Settings → Telegram account bridge** in the Ryze dashboard. Enter API ID, API hash, and phone, choose **Prepare Telegram**, complete **Start login**, and then choose **Start receiving**. The last choice saves whether receiving starts automatically after future Ryze restarts.

Use the Ryze dashboard for setup and normal operation. If a diagnosed legacy installation needs repair, follow the recovery instructions for that installation; do not use standalone scripts for first-run configuration or to bypass dashboard authorization. The first Telegram login is interactive. **Start receiving** saves the preference that restores receiving after later Ryze restarts.

## Local timer runner

The optional `ryze_timer_runner.py` script adds durable, one-shot follow-up timers for the configured owner's Telegram private chat. It saves timer state and prompt text in a separate local SQLite file under `%LOCALAPPDATA%\RyzeFramework\timer-runner\timers.sqlite3` (or the platform's user data directory), so a runner restart does not lose pending timers. The runner calls only Ryze's fixed loopback worker API; it does not call the model provider directly, execute tools, or connect to arbitrary hosts. Ryze applies its existing owner/same-chat checks and continues the owner conversation through the configured local model.

On Windows, configure and authorize the Telegram worker first. Then, from `scripts\windows`, start the background dispatcher:

```powershell
.\Invoke-RyzeTimer.ps1 -Action Start
```

Schedule a countdown or a local wall-clock time (when that time has passed today, it means tomorrow):

```powershell
.\Invoke-RyzeTimer.ps1 -Action Schedule -When After -Value 10s -TelegramUserId 123456789 -FollowUpPrompt 'Times up! Reveal the answer'
.\Invoke-RyzeTimer.ps1 -Action Schedule -When At -Value 5am -TelegramUserId 123456789 -FollowUpPrompt 'Wake-up reminder: it is 5am.'
```

Replace the sample numeric ID with the owner’s Telegram user ID; the runner requires it to be the private-chat ID as well. Delays accept seconds, minutes, hours, or days, up to 30 days. `List` shows state without printing reminder text; `Cancel -TimerId <id>` cancels a timer that has not started delivery. Keep Ryze and the authorized Telegram worker online. If Ryze is temporarily unavailable, the timer retries with backoff for up to 24 hours after its due time. The runner reports that Ryze accepted the follow-up into its processing path; the Telegram worker’s own acknowledgement is the source of truth for actual delivery. An audible alarm is not provided.

This is a local CLI timer, not automatic natural-language timer extraction from arbitrary chat messages. Schedule the timer with the PowerShell command and Ryze will generate the follow-up at expiry without you manually sending that follow-up in Telegram. Starting the runner is explicit; this change does not create a Windows Scheduled Task or silently add a new startup process.

On Linux or macOS:

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python ryze_telegram_worker.py login
python ryze_telegram_worker.py run
```

Before either command, a secure launcher must provide the required environment variables from the Local-only secrets section. Do not place actual values in a committed script or shell-history command. The login command requests the Telegram phone code and, when required, the Telegram two-step password. The session is stored only at `TELEGRAM_SESSION_PATH`; keep it in the ignored `worker/data/` directory or another owner-protected path. The run command refuses to start if `is_user_authorized()` is false.

## Hosted API behavior

The worker sends heartbeats, forwards authorized private-chat text and bounded raw-binary files, polls a small command queue, and acknowledges `pause`, `resume`, `reload_config`, `request_status`, `send_message`, and the narrowly scoped `send_file` command. The server creates user-scoped tasks and binds received files to their originating owner/chat/sender/message. File intake is limited to 5 MiB and the allowlist in the Ryze integration contract. Before a file send is recorded as successful, the worker validates its size/type/hash and confirms Telegram's returned chat/file/message details. There is no per-message approval within this explicit same-chat scope; groups, broadcasts, proactive messaging, arbitrary paths, and unrelated automation remain unsupported.

No server command is interpreted as shell, Python, filesystem or arbitrary Telegram code. The worker uses a local session lock to prevent concurrent Telethon SQLite access.

## Deployment note

The worker is a persistent local process. Keep the owner computer online for live Telegram handling and supervise it with an approved platform service manager. The owner reports the dashboard login/inbound lifecycle, sender authorization, recovery-code expiry, pause/resume/stop, same-chat replies, backup/restore, replay/failure checks, acknowledgement mismatch, and provider failure as PASS. The acknowledgement-mismatch and provider-failure results are owner-reported, not independently verified here. On owner-confirmed package `d35b770`, the owner reports file receipt with and without text, file analysis/feedback, and returning/opening the existing file as a same-chat attachment as PASS. A separate request to create and send a new Markdown summary instead returned the original README; this is owner-reported FAIL for generated-file creation/delivery through that request. The Windows service/scheduled-task configuration and secure secret-injection method are not yet selected or tested. Preserve the local session and diagnostic logs separately from Git. The hosted sandbox API is stateless at the HTTP layer; worker state and command history are stored in the Ryze database.

## Backup boundary

The Ryze dashboard and Windows ZIP backup can include the protected `worker.env` and Telethon `data\ryze-user.session` files so a restore can recover Telegram configuration and authorization. The Python virtual environment is intentionally excluded and is recreated or retained locally. Treat the backup as secret material: never send the archive, worker environment, session, API hash, phone code, or two-step password in chat.

Autonomous same-chat text replies and explicitly requested source-bound file delivery do not require manual per-message approval within this authorized scope. The server enforces pause/stop checks, sender/chat/message eligibility, duplicate prevention, content hashing, and Telegram result validation before recording a send as successful.

## Bounded file transfer and analysis

The worker accepts authorized private-chat files up to 5 MiB from this allowlist: TXT, Markdown, CSV, JSON, PDF, DOCX, PNG, and JPEG. The worker and server validate the actual byte count/type, and the server binds the file record to the originating owner, chat, sender, and Telegram message. Filenames are sanitized; file storage keys are generated by the server.

Only UTF-8 TXT/Markdown/CSV/JSON files up to 64 KiB can be analyzed, and only after the user asks about the file. The content is treated as untrusted data and sent to the configured model provider only for the requested chat-only analysis. OpenCode tools remain denied. The 24-hour lookup window is not a deletion period: uploaded files remain in local storage, and this version has no automatic file expiry or in-dashboard delete control. Message prompts and model answers may also remain in Ryze task/activity logs.

To return the latest received file, the authorized user can ask `Send me the latest file back`; the owner reports that existing-file resend worked on `d35b770` and that the returned attachment opened correctly. Generated Markdown notes from supported Telegram tasks can also be queued to the same originating private chat, but a request to summarize an uploaded file and send that summary as a new file did not generate a new artifact in the reported Windows test. Current request routing treats “send … file” as a request to resend the latest upload, while file analysis returns text. A distinct generated-summary path must be connected and tested without changing existing-file resend behavior. The worker downloads file bytes only for an acknowledged command and verifies the returned file identity, MIME type, size, SHA-256, and destination. If a send outcome is uncertain after restart, it is not automatically resent.
