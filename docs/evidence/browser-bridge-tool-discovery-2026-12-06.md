# Browser Bridge tool-discovery diagnosis — 6 December 2026

## Evidence classification

This is a repository diagnosis with sandbox tests only. It is not evidence that the Browser Bridge was contacted on Windows, and it does not close any blueprint stage.

The owner-supplied report shows the Browser Bridge sidecar as running and the SQLite-backed adapter row as `active` / `callable active`. In the corresponding Ryze conversation, OpenCode reported that it had no approved tool for the local bridge. The transcript contains no tool call, bridge request, or successful retrieval result.

## Root cause

The backend live registry in `server/openCodeLiveTools.ts` registered `ryze_browser_bridge_browse` and enforced the owner-scoped SQLite active/approval/validation/rollback gates. However, the Windows startup path did not expose that registered tool to the OpenCode model:

1. `scripts/windows/Start-Ryze.ps1` runs `scripts/windows/ensure-opencode-config.mjs` before starting OpenCode.
2. The generated `ryze-bounded-tools` plugin declared seven tools but omitted `ryze_browser_bridge_browse`.
3. The generated OpenCode permission list also omitted the Browser Bridge tool name.
4. The server-side FreeLLMAPI configuration path maintained a second static permission list with the same omission.

Therefore the dashboard's active/callable state could be correct at the control-plane level while the OpenCode model received no Browser Bridge tool schema. The model's refusal is consistent with that runtime discovery gap. The available evidence does not show that the browser service received a request.

## Source correction

The continuation-branch source now:

- declares `ryze_browser_bridge_browse` in the generated plugin with a bounded `{ url }` schema and a description limited to one public HTTPS page through the fixed, owner-approved Browser Bridge;
- routes the declared tool through the existing authenticated Ryze tool bridge under its exact tool name;
- adds only that named tool to both OpenCode allowlists, preserving the existing deny-all default; and
- describes the agent's fixed Browser Bridge capability without adding generic browsing, HTTP, credentials, or another endpoint.

The existing server-side live tool remains responsible for rejecting execution unless the owner-scoped SQLite proposal is active and contains validation evidence, an approval reference, a rollback checkpoint, and a registered fixed recipe. The recipe remains limited to `POST http://127.0.0.1:8000/browse`.

Regression tests execute the actual Windows config generator in an isolated temporary directory, load the generated plugin, assert the eight bounded tool names and Browser Bridge schema, and verify the specific permission remains under default-deny policy. A separate test covers the server-side managed permission list.

## Sandbox validation

After installing the locked repository dependencies:

- Focused Browser Bridge/config/integration tests: **13 passed across 5 files**.
- Full Vitest suite: **235 tests passed across 49 files**.
- `pnpm run check`: **PASS**.
- `pnpm run build:local`: **PASS**; the existing non-fatal large JavaScript chunk warning remains.
- `git diff --check`: **PASS**.

These results validate repository code and generated configuration only. No Windows updater, live OpenCode session, or Browser Bridge request was run in this sandbox.

## Prepared Windows update package

- Package: `RyzeFramework-Windows-BrowserBridge-ToolDiscovery-20261206-4518774.zip`
- Source commit: `4518774d162b4c1bcb0f44301c1b1bce9a71b577`
- SHA-256: `b46f00c9e0aff51e299903c1b470106eb44b2768d8542881429f1f74c2a5cb55`
- Contents: 432 source files. ZIP integrity, required updater/config files, forbidden-content exclusions, and case-insensitive Windows path-collision audits passed.
- Excluded: `.env*`, runtime databases/logs/backups, dependency/build folders, Git metadata, and prior ZIP archives.

This is a source update package, not a signed MSI and not a Windows acceptance result. For a retest, stop Ryze, verify the ZIP hash, extract it to a temporary directory, run `Update-Ryze.cmd` from the extracted directory, and start Ryze normally. Startup regenerates the managed plugin and launches OpenCode with the added tool schema. Preserve the existing installation data and use the updater's documented procedure.

## Pending owner evidence

Collect only non-secret details:

1. Which package/source revision or ZIP SHA-256 was installed for the original failed run, and whether Ryze/OpenCode were restarted after installation and activation.
2. After the package above is installed and Ryze/OpenCode restarted, whether the conversation offers/selects `ryze_browser_bridge_browse` and the exact sanitized result for the prescribed `https://example.com` request.

Do not request `.env` contents, API keys, Telegram sessions, private databases/backups, or unredacted logs. Keep `callable active` and bridge-running observations classified as control-plane evidence until an actual bounded request/result is shown.

Stage status is unchanged: Stage 1 **PARTIAL**, Stage 2 **CLOSED WITH OWNER APPROVAL** for the recorded scope, Stage 3 **INCOMPLETE**, and Stage 4 **design-only**.
