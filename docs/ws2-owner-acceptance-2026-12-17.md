# WS2 owner-device acceptance

WS2 is ready for live testing after the `WS2` GitHub Windows workflow passes. This runbook tests the installed Windows build with a local, benign fixture. It does not authorize arbitrary code, network access, package installation or shell commands.

## Gate 1: verify the build and make a backup

1. Stop the Ryze Windows worker and dashboard services.
2. Back up the Ryze data directory and record the current application version or commit marker.
3. Install or start the build that contains the `WS2` commit shown in the release notes. Verify the dashboard and worker report the same build marker.
4. Confirm that the active branch is `WS2` and that the hosted Windows workflow is green. Hosted CI is provider evidence. It is not owner-device acceptance.
5. Restart the worker and dashboard. Confirm that the owner account can still receive a normal private Telegram reply before testing executable skills.

If the build marker does not match, stop. Do not continue with a mixed dashboard/worker installation.

## Gate 2: verify the Windows sandbox before staging

In the owner’s private Telegram chat, send:

```text
/skills executable status
```

The response must identify an enforced sandbox and the Windows AppContainer + Job Object provider. It must also state that activation requires approval and that network is never granted. If the status is unavailable, unenforced, or reports a different provider, stop. Do not stage or activate a skill.

## Gate 3: prepare the benign local fixture

Copy the complete `docs/ws2-live-fixture` directory from this repository or the matching release artifact to a local Windows directory such as:

```text
C:\Temp\ryze-ws2-live-fixture
```

The directory must contain exactly these three files:

```text
skill.json
index.mjs
test.mjs
```

Do not edit the files after copying them. The fixture reads one bounded integer, doubles it, writes `output.json`, and has no dependencies or network code.

## Gate 4: stage and inspect the exact revision

From the same private owner chat, send the absolute local path. Use the path form accepted by the installed worker. For example:

```text
/skills executable stage C:\Temp\ryze-ws2-live-fixture
```

The reply must report `status=TESTED`, a revision ID, the `bounded-math` skill ID, an evidence digest, and an approval binding containing the owner, skill, revision, content digest, permissions digest, findings digest and evidence digest.

Record the complete revision ID and every digest. `TESTED` is not `ACTIVE`. If the result is blocked or rejected, preserve the response and stop. Do not retry with changed files.

The expected permissions are `L0_READ`, `L1_LOCAL_WRITE` and `L2_EXECUTE_SANDBOXED`. There must be no network permission, dependency installation or remote source.

## Gate 5: create and resolve the exact owner approval

Request an approval for the revision:

```text
/skills executable request <revisionId>
```

Check that the returned approval ID and bound digest refer to the same revision and content digest recorded during staging. Then approve it as the same authenticated owner:

```text
/skills executable approve <approvalId>
```

The approval response must say that nothing is active yet and that the approval is single-use and bound to the tested digests. Do not approve a revision after changing any fixture file. Do not use an approval ID from another owner, skill or revision.

## Gate 6: activate and run the bounded fixture

Activate only the approved exact revision:

```text
/skills executable activate <revisionId> <approvalId>
```

The response must identify `bounded-math`, the exact revision and the evidence digest. It must report the approved permissions and `network=none`.

Run the active fixture with the bounded JSON input:

```text
/skills executable run bounded-math --input {"value":7}
```

The response must report `completed`, the same active revision, a journal ID, an evidence digest and validated JSON output containing:

```json
{"sum":14}
```

The evidence must show the Windows provider, a denied network attempt and `output.json` among the changed paths. The worker must not return arbitrary stdout or stderr as persisted skill output.

## Gate 7: exercise fail-closed controls

Run these checks without modifying the fixture:

1. Repeat the same activation command. It must fail closed because the approval is single-use or already consumed.
2. Attempt to run with an input outside the declared schema. It must be rejected without starting an unbounded process.
3. If the worker exposes cancellation during a run, cancel it and verify that the journal records cancellation and no successful output is returned.
4. Request rollback after a second approved revision exists, or use the available rollback path for the active revision. Confirm that both revisions remain retained and that rollback is audited.
5. Run the status command again. Confirm that the active revision and evidence remain bound to the exact tested content.

Do not test with a modified script, a network request, a package install, an arbitrary command or a production skill. Those actions are outside this acceptance scope.

## Acceptance record

Record the following with the date, build marker and owner identity:

- hosted Windows workflow URL and commit;
- owner-device build marker;
- sandbox status and provider;
- stage ID and revision ID;
- content, permissions, findings and evidence digests;
- approval ID and approval result;
- activation result;
- run journal ID and validated `{ "sum": 14 }` output;
- network-denied evidence and `output.json` change evidence;
- replay, invalid-input, cancellation and rollback results;
- any blocked or failed operation.

WS2 may be marked ready for live testing after the hosted Windows lifecycle gate passes and this owner-device record is complete. Keep the overall project disposition as `STAGE 3 INCOMPLETE` until all independent Stage 3 gates are closed.
