# Continuation Prompt for the Next AI — RyzeFramework

You are continuing the existing `RyzeFramework` repository. Do not create a replacement project, parallel implementation, or new architecture. Preserve the origin blueprint, documented stage separation, owner authorization model, and existing safety boundaries.

## Repository and current branch

Repository:

```text
https://github.com/mohdnurkhairulnizam/RyzeFramework.git
```

Current branch:

```text
feature/durable-owner-continuation
```

Current pushed head:

```text
c8d618b fix: preserve project memory history
```

The immediately relevant commits are:

```text
699cc03 feat: add governed browser bridge adapter management
5e993d5 fix: manage browser bridge from dashboard
c8d618b fix: preserve project memory history
```

Clone/fetch the current branch and inspect the actual remote head before editing:

```bash
git clone --branch feature/durable-owner-continuation --single-branch https://github.com/mohdnurkhairulnizam/RyzeFramework.git
cd RyzeFramework
git fetch origin --prune
git status --short --branch
git log --oneline --decorate -10
```

Do not force-push, reset, clean, overwrite uncommitted work, or merge into `main` without explicit owner approval. Existing unrelated untracked artifacts may appear in the workspace and must not be staged:

```text
docs/vendor/public-apis/LICENSE
ryze-windows-source-20261204-2fc96c8.zip
ryze-windows-source-20261204-6ea7531.zip
ryze-windows-source-20261204-996197f.zip
ryze-windows-source-20261204-b62442f.zip
ryze-windows-source-20261205-58abf22.zip
```

## Read first

Read these before planning:

1. `docs/current-stage-handoff.md`
2. `docs/project-memory.md`
3. `docs/blueprint-implementation.md`
4. `docs/origin-blueprint.md`
5. `docs/ryze-playbook.md`
6. `docs/mempalace-production-integration-gate.md`
7. `server/catalogAdapterEvolution.ts`
8. `server/catalogAdapterPersistence.ts`
9. `server/browserBridgeAdapter.ts`
10. `server/browserBridgeService.ts`
11. `client/src/pages/Home.tsx`
12. this file

## Architecture and non-negotiable boundaries

- Ryze is a local-first, owner-scoped Windows application with a Node/TypeScript server, React dashboard, SQLite persistence, optional OpenCode + FreeLLMAPI chat, and optional Telegram bridge.
- SQLite remains the operational and authoritative memory store.
- MemPalace is the selected external-memory implementation target, but remains optional/rebuildable, projection-oriented, and non-authoritative. Live Ryze routers remain SQLite-backed.
- Do not enable live MemPalace authority, automatic memory formation, broad MCP/skill writes, cross-agent memory sharing, or generated executable-code loading.
- Do not enable unrestricted HTTP, unrestricted browsing, arbitrary shell execution, credential handling, generic network access, autonomous self-promotion, or silent external side effects.
- Telegram and dashboard are communication surfaces for the same authenticated owner authority; Telegram is not a separate authority.
- Preserve owner scoping, provenance, versioning, restricted retrieval, conflict confirmation, rollback, export/restore, redacted logs, and fail-closed behavior.
- Public-apis remains discovery/catalog metadata. Catalog entries are not automatically executable providers.
- Never use private production data, real credentials, live databases, Telegram sessions, backups, `.env` files, or private logs for sandbox tests.

## Stage position

### Stage 1 — Foundation and execution engine

**PARTIAL — pending intended-environment acceptance.** Existing repository and owner-reported Windows evidence cover much of the local application, FreeLLMAPI/OpenCode path, Telegram boundary, UI behavior, backups, and memory behavior. Do not claim complete Stage 1 acceptance until the remaining exact-package Windows evidence is reconciled.

### Stage 2 — Identity and advanced memory

**CLOSED WITH OWNER APPROVAL for the documented signoff scope.** SQLite is canonical. MemPalace Gate 0, provider-neutral Gate 1, Linux replay, disposable projection/replay, provider-unavailable recovery, and deletion reconciliation have bounded evidence. Do not generalize synthetic or owner-reported evidence to live production data.

### Stage 3 — Governed autonomy and recovery

**INCOMPLETE.** The current authorized slice is governed metadata evolution and bounded continuation infrastructure. Runtime activation, autonomous executable promotion, unrestricted tools, production watchdog deployment, and full crash-recovery acceptance are not complete.

### Stage 4 — Duplication and branching

**Not implemented/design only.**

## Browser Bridge implementation now under owner testing

The governed adapter-management layer now supports:

- owner-scoped catalog adapter proposal creation;
- fixed Browser Bridge proposal creation;
- proposal listing;
- versioned editing of pre-approval proposals;
- non-destructive block/remove with audit history retained;
- proposal hash integrity validation;
- strict bounded router input for adapter edits;
- dashboard display under **Settings → Governed adapter registry**.

The fixed Browser Bridge contract is:

```text
provider key: ryze-browser-bridge
origin:       http://127.0.0.1:8000
path:         /browse
method:       POST
auth mode:    none
```

The packaged `browser_bridge.py` is owner-reviewed fixed source. It accepts only public HTTPS URLs without embedded credentials, rejects private/loopback/link-local/reserved/multicast destinations, bounds returned markdown to 256 KiB, and returns `{ success, url, markdown, error }`. The Uvicorn service is started on loopback only. It does not implement generic HTTP, credentials, cookies, CAPTCHA handling, shell execution, generated code, or autonomous promotion.

The local dashboard now provides:

1. **Prepare local Browser Bridge** — provisions the packaged script, installs pinned FastAPI/Uvicorn/Crawl4AI/Playwright dependencies through Python 3.12, and installs Chromium.
2. **Start Browser Bridge** — starts the bounded Uvicorn service on `127.0.0.1:8000`.
3. **Stop Browser Bridge** — stops the dashboard-managed bridge process.
4. **Add adapter proposal** — creates the metadata-only proposal.
5. **Save versioned edit** — creates a new version and blocks the old pre-approval row.
6. **Block / remove** — transitions the proposal to terminal `blocked` without deleting history.

The command wrappers remain maintenance/recovery fallbacks, but normal owner setup should use the dashboard and should not require manually copying `browser_bridge.py` or running PowerShell.

## Package currently being tested

The current clean source package is:

```text
/home/ubuntu/RyzeFramework-Windows-BrowserBridge-Dashboard-20261206-c8d618b.zip
```

SHA-256:

```text
47a517019c97176ba8183d5797a1988cc57282d0e486899f7cc411f2f7a44be7
```

It was created with `git archive` from the pushed head and contains the packaged bridge source. It contains no owner passwords, provider keys, Telegram sessions, databases, logs, backups, `node_modules`, or `dist` output.

## Current repository evidence

At the current checkpoint:

- full Vitest suite: **48 files / 228 tests passed**;
- `pnpm run check`: passed;
- `pnpm run build:local`: passed with the existing non-fatal large-chunk warning;
- `git diff --check`: passed;
- Browser Bridge proposal validation: `allowed: true`, `requiresOwnerApproval: true`;
- no live Windows Browser Bridge connection has been verified yet;
- no claim has been made that the owner’s Windows VM has accepted the new dashboard-only provisioning path.

## Owner testing currently in progress

The owner should extract/update the package, start Ryze, open:

```text
http://127.0.0.1:3777/
```

Then:

1. Sign in.
2. Open **Settings**.
3. Open **Governed adapter registry**.
4. Click **Prepare local Browser Bridge**.
5. Wait for dependency and Chromium preparation to finish.
6. Confirm the card changes to `prepared`.
7. Click **Start Browser Bridge**.
8. Confirm the card changes to `running`.
9. Click **Add adapter proposal**.
10. Confirm a proposal appears with status `proposed`.
11. Optionally test **Save versioned edit** and confirm the prior proposal becomes `blocked` while the new proposal appears.
12. Test **Block / remove** and confirm audit history remains visible.
13. Do not claim live browsing or activation yet; the validation/approval/recipe workflow is still a separate pending implementation.

The terminal window opened by the old `Start-BrowserBridge.cmd` wrapper may remain visible because that wrapper runs Uvicorn in the foreground. The new dashboard-managed service is intended to avoid requiring an open terminal. If the owner reports an empty terminal, first determine whether it is the old wrapper before closing it; use the dashboard Stop control when possible.

## Pending owner input/feedback

Wait for the owner to report:

- whether the new package installs or updates successfully on the Windows VM;
- whether **Prepare local Browser Bridge** completes successfully;
- whether Python 3.12 is detected automatically;
- whether Chromium installation completes;
- whether the dashboard reports `prepared` and then `running`;
- whether an unexpected terminal remains open after dashboard preparation/start;
- whether the Browser Bridge process survives normal dashboard use;
- whether Add/Edit/Block operations behave as expected;
- any exact dashboard error text, PowerShell error, or redacted log excerpt;
- whether the owner is ready to test the approved `/browse` connection with a safe public HTTPS page.

Do not request or accept passwords, API keys, Telegram sessions, private backups, or unredacted logs.

## Next implementation after owner feedback

Do not jump directly to unrestricted execution. The next governed implementation is:

1. Add a dashboard-visible static validation transition for pre-approval proposals.
2. Add explicit owner approval handling for adapter activation.
3. Add or verify a registered Browser Bridge recipe without persisting executable generated code.
4. Require a rollback checkpoint before active promotion.
5. Add focused router/persistence tests for owner scoping, transitions, and blocked history.
6. Only after those gates and owner approval, test the live loopback Browser Bridge connection.

A successful dashboard setup is not adapter activation. A successful `/browse` response is not unrestricted browsing. Keep those evidence classes separate.

## Required validation before future commit/push

For intentional code changes, run:

```bash
pnpm exec vitest run
pnpm run check
pnpm run build:local
git diff --check
```

Before committing, inspect the staged diff and ensure unrelated ZIP/license artifacts remain unstaged. Commit only intentional changes, never force-push, push the current feature branch, and report the full commit hash, package SHA-256, validation results, owner-tested results, and remaining risks.
