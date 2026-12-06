# Ryze Windows Update and Live Correction-Bridge Test Guide

This is an **update**, not a new installation. It preserves the existing Ryze `.env`, owner password, SQLite database, local files, logs, and Telegram configuration.

## Package

Use the revised package supplied with this guide. It contains `Update-Ryze.cmd`, the live test wrapper, and the disposable fallback test.

Do not run `Install-Ryze.cmd` on the laptop where Ryze is already installed.

## A. Update the existing installation

1. If Ryze is running, open the existing installed Ryze folder and run `Stop-Ryze.cmd`.
2. Make a normal private backup first if you have not done so recently.
3. Extract the revised ZIP to a **temporary folder**. Do not extract it over the installed folder. For example:

   `C:\Temp\RyzeFramework-CorrectionBridge-Update`

4. In the extracted folder, double-click `Update-Ryze.cmd`.
5. The updater checks that an existing installation is present, copies application files, preserves the installed `.env` and data, installs locked dependencies, rebuilds native packages, and rebuilds the local application.
6. When it finishes successfully, launch Ryze using the `Start-Ryze.cmd` in the installed folder, normally:

   `C:\Users\<you>\AppData\Local\Programs\RyzeFramework\Start-Ryze.cmd`

7. Open `http://127.0.0.1:3777/` and sign in using the **existing** owner password.

If the updater reports that Ryze or OpenCode is still running, run `Stop-Ryze.cmd` from the installed folder and rerun the updater. If the updater fails, do not delete the installed data directory; preserve the console output.

## B. Actual running-system test (recommended)

This test calls the running Ryze server over its local HTTP/tRPC API. It is not an isolated unit test.

1. Start Ryze with the installed folder's `Start-Ryze.cmd`.
2. Confirm the dashboard opens at `http://127.0.0.1:3777/`.
3. Leave Ryze running.
4. From the **extracted update folder**, double-click `Test-Live-CorrectionBridge.cmd`.
5. Enter the existing Ryze owner password when prompted.
6. Wait for the JSON result.

The test creates one clearly labelled live test task, one owner correction, and one approved Experience Memory lesson in the existing local database. It does not send Telegram messages, change Telegram settings, activate a skill, or modify permissions.

### Expected PASS output

The output must contain values equivalent to:

```json
{
  "result": "PASS",
  "correctionStatus": "approved",
  "lessonStatus": "active",
  "retrieved": true,
  "ownerScoped": true,
  "telegramChanged": false
}
```

The output also includes a generated `taskId`, `correctionId`, and `lessonId`.

### Meaning of PASS

A PASS proves that the installed and running application can:

- authenticate the existing owner;
- create a real task in the existing local database;
- capture an explicit owner correction linked to that task and session;
- keep the correction pending before approval;
- approve the correction through the real API;
- persist and link the approved Experience Memory lesson;
- retrieve the approved lesson through bounded owner-scoped retrieval; and
- leave Telegram behavior unchanged.

This proves the correction-and-lesson bridge is running. It does not prove all Stage 3 criteria, executable skill promotion, watchdog recovery, or production deployment.

## C. Expected FAIL outcomes

| Result | Meaning | Action |
|---|---|---|
| `ECONNREFUSED` or connection failure | Ryze is not running or the port is different | Start Ryze and retry; do not reinstall |
| `HTTP 401` from login | Wrong existing owner password | Retry carefully; do not change `.env` |
| `HTTP 403` from login/API | Test was not run from the local machine/origin | Run it directly on the Windows laptop |
| `correction was not captured as pending` | Capture lifecycle is broken | Preserve output and stop the test |
| `lesson was not active` | Approval/persistence path is broken | Preserve output and stop the test |
| `lesson was not returned` | Retrieval path is broken | Preserve output and stop the test |
| updater says Ryze is running | Safe update lockout | Run installed `Stop-Ryze.cmd`, then retry update |

Do not treat a test that merely opens the dashboard as a pass for this feature.

## D. Optional disposable test

`Test-CorrectionBridge.cmd` is still available. It uses a temporary synthetic database and does not test the running installation. Use it only to separate database/schema problems from live server/authentication problems.

## E. Test record

Record locally:

- Windows version;
- Node.js version;
- package SHA-256;
- update result;
- live test result;
- generated task/correction/lesson IDs;
- date/time;
- any error text.

Do not upload or commit `.env`, `LocalAppData\RyzeFramework\data\ryze.sqlite`, Telegram session files, or private backup archives.
