# Ryze Windows Correction-Bridge Test Guide

This guide tests the Stage 2–Stage 3 correction-and-lesson bridge from the revised Windows package. The package is based on commit `6b6f5c3` plus the disposable smoke-test wrapper.

## What this test proves

The test verifies that Ryze can:

1. capture an explicit owner correction;
2. link it to an owner-owned task and session;
3. keep the correction pending until approval;
4. create and activate an Experience Memory lesson only after owner approval;
5. retrieve the approved lesson through bounded owner-scoped retrieval; and
6. create a disabled Evolving Skill proposal for a capability gap.

It does **not** activate executable skills, change permissions, modify Telegram, or claim Stage 3 completion.

## A. Install the revised package

1. Install **Node.js 22 or 24 LTS, 64-bit** on Windows.
2. Download and extract the supplied `RyzeFramework-Windows-CorrectionBridge-20261201-6b6f5c3.zip` to a temporary folder, for example:

   `C:\Temp\RyzeFramework-CorrectionBridge`

3. Open the extracted folder and double-click `Install-Ryze.cmd`.
4. When prompted, create a local owner password of at least six characters and enter it again.
5. Allow the installer to finish. Internet access is required while it installs locked dependencies and builds the local app.
6. Start the dashboard with `Start-Ryze.cmd`.
7. Sign in at `http://127.0.0.1:3777/` using the owner password.

Do not install over an existing Ryze directory. Use a disposable Windows profile or a new installation directory for this test.

## B. One-click disposable smoke test

This is the recommended first test.

1. Stop the running app with `Stop-Ryze.cmd`.
2. Double-click `Test-CorrectionBridge.cmd` in the installed Ryze folder.
3. Wait for the JSON result.
4. Confirm that it contains:

```json
{
  "result": "PASS",
  "ownerScoped": true,
  "correctionStatus": "approved",
  "lessonStatus": "active",
  "retrieved": true,
  "disabledCapabilityProposal": true
}
```

The smoke test uses a temporary synthetic SQLite database under the Windows temporary directory and deletes it afterward. It does not use your normal `LocalAppData\RyzeFramework` profile, Telegram session, or private memory.

If the test fails, preserve the console output and the exit code. Do not copy your normal database or `.env` file into the test directory.

## C. Simple manual owner-correction test

The current bridge API is backend-ready. If a dashboard screen for correction capture is not yet present in the build, use the one-click smoke test above as the functional verification. The expected manual behavior is:

1. Create or select a task whose answer is intentionally considered wrong.
2. Submit an explicit correction with wording such as:

   > The answer was wrong because the issue was task interpretation, not Telegram transport. Do not change Telegram for this case.

3. Classify it as `interpretation_error` or `capability_gap`.
4. Propose the lesson:

   > Separate transport failures from interpretation and artifact-selection failures before changing Telegram code.

5. Confirm that the correction is initially `pending`.
6. Review the original task/answer references, owner statement, proposed lesson, tags, and duplicate/conflict results.
7. Approve it explicitly.
8. Retrieve correction lessons using a bounded query such as `transport interpretation artifact selection`.
9. Confirm that the approved lesson appears with Experience Memory status `active`.
10. For a `capability_gap` correction, confirm that the related Evolving Skill proposal remains `disabled` and is not executed automatically.

## Expected safety behavior

- A correction cannot reference another owner’s task or session.
- A pending lesson must not appear in normal Experience Memory retrieval.
- One correction cannot modify Telegram behavior or permissions.
- One correction cannot activate an Evolving Skill.
- Protected System Memory is not rewritten by this flow.
- The proposal remains metadata-only and disabled until a separate Stage 3 approval/deployment process exists.

## Test result record

Record these values locally:

- Windows version:
- Node.js version:
- Package SHA-256:
- Installer result:
- Smoke-test result:
- Date/time:
- Any error message:

Do not upload or commit `.env`, `LocalAppData\RyzeFramework\data\ryze.sqlite`, Telegram session files, or private backup archives.
