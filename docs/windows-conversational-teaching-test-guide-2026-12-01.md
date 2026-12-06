# Ryze Windows Update and Conversational Teaching Test Guide

This is an **update**, not a new installation. It preserves the existing Ryze `.env`, owner password, SQLite database, local files, logs, and Telegram configuration.

## 1. Update the existing installation

1. Stop the installed Ryze application with the installed `Stop-Ryze.cmd` if it is running.
2. Make a private backup before updating.
3. Extract this ZIP to a temporary folder, not over the installed folder.
4. Run `Update-Ryze.cmd` from the extracted folder. Do not run `Install-Ryze.cmd`.
5. When the updater finishes, start Ryze with `Start-Ryze.cmd` from the installed folder.
6. Open `http://127.0.0.1:3777/` and sign in with the existing owner password.

If the updater says Ryze or OpenCode is still running, stop the installed application and rerun the update. Do not delete the installed data folder or `.env`.

## 2. Test natural-language teaching in the real running system

Use the normal Ryze dashboard task/chat box in the same session. This test does not require Telegram and does not change Telegram settings, permissions, System Memory, or executable skills.

### A. Create an original task

Enter an ordinary task such as:

```text
Create a short briefing note about why the correction-and-lesson bridge is useful.
```

Wait until the task has a result or summary.

### B. Send an explicit correction

In the same session, enter a correction that clearly identifies the mistake. For example:

```text
The previous answer was wrong. The real issue is interpretation, not Telegram transport. Lesson: Treat Telegram as a communication medium and focus capability debugging on interpretation, planning, answer selection, file creation, and artifact selection.
```

### Expected proposal

Ryze should create a completed teaching task and reply with a proposal similar to:

```text
I detected this as a correction to task <task-id>. Proposed Experience Memory lesson: “...” Reply “yes” to save it, or “no” to discard it.
```

At this point the correction must still be pending and must not yet be active Experience Memory.

### C. Approve it explicitly

Reply in the same session with exactly:

```text
yes
```

### Expected approval result

Ryze should reply with wording equivalent to:

```text
Correction approved and saved as Experience Memory (lesson <memory-id>).
```

Verify in the dashboard memory/correction views that:

- the correction status is `approved`;
- the lesson status is `active`;
- the lesson is owner-scoped and linked to the correction and original task;
- Telegram settings and behavior are unchanged; and
- no permission or skill was silently activated.

## 3. Optional rejection test

In a separate correction flow, send an explicit correction and wait for the proposal. Reply:

```text
no
```

Expected result: Ryze says it did not save the correction. The correction is `rejected`, and no active Experience Memory lesson is created from it.

## 4. Capability-gap boundary test

Use a clearly explicit statement such as:

```text
Correction: Ryze cannot select the correct output artifact; this is a missing capability. Lesson: Propose artifact-selection capability work for owner review.
```

Approve it with `yes`. The Experience Memory lesson may become active, but any Evolving Skill record must remain a disabled metadata-only proposal. One correction must never activate a skill or grant permissions.

## 5. Ordinary prompt safety check

Send a normal task such as:

```text
Create a checklist for testing the local dashboard.
```

It must continue through the ordinary task path and must not create a correction proposal.

## Pass criteria

The live test passes when explicit corrections are linked to the latest task in the same owner session, proposals require an explicit `yes` or `no`, `yes` activates only reviewed Experience Memory, `no` discards the proposal, ordinary prompts remain ordinary tasks, and no Telegram or permission behavior changes.

This test demonstrates the conversational teaching integration. It does not claim that all Stage 3 blueprint criteria, executable skill promotion, or general authorized tool execution are complete.
