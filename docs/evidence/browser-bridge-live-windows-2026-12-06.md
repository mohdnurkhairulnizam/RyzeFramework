# Owner-reported live Windows Browser Bridge result — 6 December 2026

## Evidence classification

This is **owner-reported Windows evidence** for source package `RyzeFramework-Windows-BrowserBridge-EnvelopeHealth-20261206-a047859.zip` (revision `a047859`, SHA-256 `1106e1387161d68030909e85c1263dd747cbbf22a48627eecfeea116791cafb9`). The owner supplied the visible updater outcome, the registry status, and the Ryze conversation text. No private database, `.env` content, key, session file, or unredacted log was requested or supplied.

It closes the bounded live check that was pending all day: one owner-approved read of one public page through the fixed local Browser Bridge. It does **not** close Stage 1, Stage 3, or the origin blueprint.

## What the owner reported

1. `Update-Ryze.cmd` reported **complete** when run from the extracted `a047859` package. The critical-file manifest gate that rejected the previous package passed, confirming the packaging correction.
2. The governed adapter registry showed the Browser Bridge adapter as **callable active**.
3. The request was sent from an authorized private Telegram chat, which Ryze routed through the local OpenCode service and the FreeLLMAPI gateway with bounded tool mode active.
4. The Ryze conversation returned:

```
The bridge responded — live connection confirmed!
1. Did the local bridge respond? Yes.
2. Returned success value: true
3. Returned URL: https://example.com/
4. Sanitized markdown summary: The page states that this domain is reserved for use in
   documentation examples without needing permission, is not a real service, and should not
   be relied on for testing or monitoring. The same message is provided in several languages
   (English, Arabic, Chinese, French, Russian, Spanish), with a link to IANA's help page on
   example domains.
5. Redacted error: None — the error field was empty.
```

5. The task log recorded `OpenCode completed the bounded owner-scoped workflow; no unapproved local or external action was run.` The same reply was returned on the dashboard surface.

## What this establishes

- The refreshed package installed past the manifest gate, so the tool-discovery, safe-failure-category, and envelope fixes are now on the target Windows machine.
- OpenCode exposed and selected the fixed `ryze_browser_bridge_browse` tool for an ordinary natural-language request.
- The owner-scoped SQLite proposal was active with validation evidence, owner approval, and a rollback checkpoint, so the tool's execution gate admitted the call.
- A bounded request reached the fixed endpoint `http://127.0.0.1:8000/browse` and the Crawl4AI/Chromium sidecar returned the real page.
- The governed adapter accepted the sidecar envelope, including the empty error field, and the bounded result reached both communication surfaces under the same owner authority.
- The Telegram surface and the dashboard produced the same bounded result; Telegram acted as a communication surface, not as a separate authority.

## What this does not establish

- It does not show a request count, retry count, or whether the model made any additional tool calls; only the returned envelope and summary are evidenced.
- It does not establish general browsing, research, crawling of multiple pages, authenticated pages, private destinations, or any capability beyond one public HTTPS page per call.
- It does not test the sidecar's failure paths, a slow or unreachable page, a non-2xx bridge response, or a large page.
- It does not provide the restart-persistence check: whether `running (health confirmed)` and the active proposal survive a Ryze restart, and whether the callable tool rehydrates the fixed recipe afterwards, remains **unverified**.
- It does not exercise the archive/block/restore controls, proposal retry, or any other adapter lifecycle action on Windows.

## Note on model wording

The assistant reply added: "From now on, you can just ask me to read, research, or analyze any public web page and I'll route it through the bridge." That is model-level phrasing, not a capability change. The enforced boundary remains: one public HTTPS URL per call, validated by the governed adapter, sent only to the fixed owner-approved loopback endpoint, with no credentials, private/loopback/link-local destinations, custom ports, generic HTTP, or unrestricted browsing. The reply should be read with that boundary; a bounded instruction tightening so the agent does not overstate its scope is proposed for the next work package rather than claimed here.

## Stage disposition

Stage 1 remains **PARTIAL**; Stage 2 is closed only for its approved signoff scope; Stage 3 remains **INCOMPLETE**; Stage 4 remains **design-only**. This evidence satisfies one bounded Browser Bridge capability check inside the Stage 3 governed-adapter slice. The independent watchdog, crash detection, service recovery, diagnostic preservation, owner notification, and recovery-incident recording that the origin blueprint requires remain open.
