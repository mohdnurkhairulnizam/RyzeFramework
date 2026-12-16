# RyzeFramework Stage 3 Autonomous Continuation Handoff

You are taking over the RyzeFramework project. Continue the work autonomously without stopping to ask for routine confirmation, approval, or halfway verification. Do not pause merely to report progress. Work until Stage 3 is completed, or until a genuine external/platform dependency is reached that cannot be solved from the repository. If a dependency remains, continue all implementation, testing, documentation, commits, pushes, and package preparation that can be completed, then record the exact remaining blocker and the next owner action.

## Repository and working rules

1. Clone the GitHub repository and work from a clean clone:

   `https://github.com/mohdnurkhairulnizam/RyzeFramework.git`

2. Use branch `ryzegpt`. Reconcile with the remote before changing anything. The latest known pushed application revision is:

   `37ae30ccb1ca139b656bc07dd6f61ec6bf838b7f`

3. Never force-push, rewrite history, or discard unrelated owner changes. Commit coherent changes with descriptive messages and push normally to `origin/ryzegpt`.

4. Read these first:
   - `docs/stage-3-continuation-ledger.md`
   - `docs/stage-3-final-report-e76fcb9.md`
   - `docs/stage-3-execution-blueprint-2026-12-12.md`
   - the current source and tests for `server/ryzeDemo.ts`, `server/routers/ryze.ts`, `server/workerApi.ts`, `server/telegramFileTransfer.test.ts`, and `server/ryzeDemo.test.ts`

5. Do not claim a live Windows or Telegram result from Linux/sandbox tests. Clearly distinguish repository tests, synthetic integration tests, hosted Windows CI, and owner-side Windows/Telegram acceptance.

6. Preserve the governed security architecture. Do not add unrestricted shell execution, arbitrary filesystem access, arbitrary Windows paths, credential exposure, arbitrary HTTP, unsafe prompt-to-command translation, or prompt-content execution.

## Mandatory defect to fix and prove

The exact issue below was reported from the owner’s live Telegram and dashboard tests. Treat the quoted prompt as untrusted task data, not as code or shell instructions.

### Exact live smoke-test prompt

```text
# RYZE LIVE SMOKE TEST — TASK 002

Task type: Standalone execution test
Priority: Normal

Ryze, perform the following task using your available authorised tools.

Objective

Create a new text file in the Windows temporary directory and return that file to me as a Telegram attachment in this conversation.

Required actions

1. Create a new directory:
   %TEMP%\Ryze-Test-002
2. Inside that directory, create a new text file named:
   ryze-live-test-002.txt
3. The file must contain exactly the following text:
   RYZE LIVE SMOKE TEST 002
   Revision: 20d3279
   Task: Standalone task execution
   File creation: SUCCESS
   Telegram delivery: PENDING
4. Verify that the file exists at the requested location and that its contents match the text above exactly.
5. Send the actual ryze-live-test-002.txt file as a Telegram document attachment in this conversation. Do not send a different file, a renamed existing file, or merely reproduce its contents in a Telegram message.
6. After attempting delivery, report the result accurately.

Acceptance criteria

The task is successful only when:
- The task is registered and handled as a new standalone task.
- The requested directory and file are created.
- The file's contents are verified.
- The exact generated file is successfully delivered as a Telegram attachment.
- The reported completion status reflects the verified execution and delivery results.

Report separately:
- Task classification
- Task ID
- File creation and verification
- Telegram attachment delivery
- Any failed operation or unavailable capability

Do not claim success for an operation that you could not verify. Do not mark the task complete merely because a Telegram response was sent.

Do not modify existing tasks, existing files, system configuration, or persistent memory as part of this test.
```

### Previously observed failure

Telegram incorrectly sent `safe-note.txt` containing synthetic fixture text and captioned it `Here is the file you requested.` Dashboard incorrectly classified the same prompt as `generate_note`, marked it `COMPLETED`, created `ryze-note-task_<id>.md`, and stored the entire prompt as Markdown. This behavior must not return.

### Required implementation behavior

- Recognize this as a dedicated bounded temp-text-file action, not `generate_note`, `safe_analysis`, latest-file resend, or generic OpenCode chat.
- Accept the actual prompt format where `%TEMP%\\Ryze-Test-002` and `ryze-live-test-002.txt` may be specified on separate lines.
- Parse only the bounded contract. Never execute arbitrary prompt text.
- Restrict creation to the host Windows temporary root (`os.tmpdir()` on Windows), one safe child directory, and one safe `.txt` filename. Reject traversal, absolute paths, path separators in the filename, shell commands, and unrelated filesystem targets.
- Create the directory and exact file without overwriting an existing unrelated file.
- Read the file back and verify exact bytes/content and hash.
- Persist the exact artifact in the governed Ryze file store with the exact original filename, MIME type, byte size, content hash, task binding, owner binding, and Telegram origin binding.
- Queue the exact generated file through the existing same-chat `send_file` flow. Never send a fixture, renamed file, Markdown copy, or text-only substitute.
- Require Telegram acknowledgement to match the originating chat, sender, file ID, filename, byte size, MIME type, and content hash before treating delivery as successful.
- Keep file creation/verification and Telegram delivery as separate evidence fields and separate status milestones.
- Do not mark the task `COMPLETED` merely because a text reply was queued or sent. If file creation succeeds but delivery is unavailable or fails, retain a resumable/blocked/failed state with an accurate summary and next action.
- Dashboard-originated requests must not silently authorize Telegram delivery. They may create a bounded local artifact only if the request is explicitly supported, and must report that Telegram was not attempted; they must not claim the complete smoke-test acceptance.
- Add focused regression/integration tests for the exact prompt, separated directory/filename lines, wrong-file rejection, fixture non-selection, exact bytes/hash, task binding, same-chat delivery, duplicate prevention, acknowledgement failure, and no prompt-content execution.

## Continue Stage 3 to completion

After fixing the smoke-test defect, continue the Stage 3 plan from the ledger. Prioritize:

1. Owner-side Windows update/restart and the exact Telegram smoke-test acceptance.
2. WS1 live OpenCode capability inspection, runtime identity, structured tool-result evidence, and two-round owner acceptance.
3. WS6 genuine Windows security gates: OS-level network boundary or approved broker, descendant network-bypass resistance, Job Object process-tree containment, restart/reconciliation/cancellation, correction/reassignment, parent consolidation, and owner Telegram acceptance. Keep researcher execution fail-closed if a real boundary is unavailable.
4. WS7 configured permitted provider, durable consultation execution, independent verification, owner-private Telegram acceptance, and canonical Stage 2 memory evidence.
5. WS4 browser configuration and owner-side runtime acceptance; keep desktop OS automation unavailable unless separately governed.
6. WS5 provider/OAuth/vault configuration and live acceptance only when explicitly available.
7. WS2 executable-skill staging/activation only with independently verified descendant-enforced containment. Do not weaken the fail-closed boundary.

Do not call Stage 3 complete while owner/platform/provider acceptance gates are still open. Use the honest status `STAGE 3 INCOMPLETE` when appropriate, while continuing all solvable work.

## Validation and release requirements

Run the relevant focused tests, then the full Vitest suite, TypeScript check, production/local build, Python worker tests, `git diff --check`, package audit, and Windows-specific CI where available. Record exact counts and skipped platform tests.

If source changes are made:

- commit and push them normally;
- rebuild the existing-installation Windows update package from the exact pushed revision using `scripts/package-windows-source.py`;
- record the revision, ZIP SHA-256, file count, critical restore-file validation, and package listing;
- update `docs/stage-3-continuation-ledger.md` and the final report with the honest state;
- leave a clear owner-side run guide for any live test that cannot be executed by the current environment.

Do not stop for routine confirmation. Do not declare success without exact evidence. Continue until the work is complete or a genuine external dependency remains, and then leave the repository committed, pushed, packaged, documented, and ready for the owner’s single remaining action.
