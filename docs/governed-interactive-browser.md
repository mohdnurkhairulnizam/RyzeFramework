# Governed interactive browser — WS4 implementation contract

Ryze implements real Chromium-family browser control through the Chrome DevTools Protocol (CDP). It does not extend or replace the existing public-HTTPS Browser Bridge retrieval recipe. Microsoft Edge and Chrome/Chromium share Chromium's CDP.

## Security boundary

External navigation is HTTPS-only and requires an owner-authorized exact-origin allowlist. Configure `RYZE_BROWSER_ALLOWED_ORIGINS` with a comma-separated list of up to 16 exact HTTPS origins before registering the tools, for example `https://example.com`; paths, queries, fragments, userinfo and wildcard entries are invalid. Missing allowlist fails closed. A runtime constructed with `urlPolicy.allowedOrigins` can also be tested independently, but the production tool registry uses the process environment policy.

Navigation rejects `javascript:`, `data:`, `file:`, credential-bearing URLs, private/loopback/link-local/metadata destinations, custom external ports and disallowed origins. DNS answers are checked. `about:blank` remains available for safe tab reset. The browser's later DNS resolution cannot be pinned by the Node client, and arbitrary page JavaScript can initiate its own network requests; the URL gate is not a hostile-site network sandbox. The owner must verify robots.txt and site terms/ToS permit the intended interaction; this feature does not grant permission to scrape, bypass restrictions or automate prohibited activity.

Form submission, clicks, Enter, uploads and downloads require both the existing OpenCode L2 bridge approval and a separately persisted exact browser action digest bound to owner/session/page-origin/target/payload. The first execution attempt returns confirmation-required before dispatch. Prepare is local metadata only. Completed sensitive actions are not replayed; uncertain/interrupted actions remain non-executable. Typed text is not persisted in action audit records. Credential/token fields are rejected and recognizable credential syntax in typed text is denied. The owner must enter credentials directly in a visible browser. Free-text heuristics cannot prove that an arbitrary string is not a secret; never place credentials in model prompts, tool input or memory.

URLs stored in session records and returned in tool results have userinfo and recognized credential query fields removed. Errors do not include browser process command lines or page credential values. CAPTCHA/hCaptcha/reCAPTCHA, one-time-code/MFA fields and challenge wording stop model interaction with a clear owner-required error; no challenge solving or bypass is attempted. Detection is heuristic, not a complete anti-bot/MFA detector.

## Registry and initialization wiring

The registry contract is `registerGovernedBrowserTools(registry)` and `describeGovernedBrowserCapabilities()`. The latter returns capability inventory entries, not a JSON execution result. Register only once per registry. Configure the owner allowlist and browser executable before opening a session.

```ts
registerGovernedBrowserTools(registry);
await initializeGovernedBrowserRuntime();
```

The runtime uses `RYZE_BROWSER_BINARY` when set to an absolute Edge/Chrome/Chromium executable path; otherwise it discovers Edge-first on Windows and Chromium/Chrome candidates on Linux. Dedicated profiles are under `%LOCALAPPDATA%\RyzeFramework\browser` (or the home directory on Linux). CDP binds only to `127.0.0.1` with an OS-assigned port. Only a fixed argument list and generated profile are used. No arbitrary CDP or JavaScript tool is exposed. `ryze_browser_open_session` defaults to headless; use `{visible:true}` for owner-entered credentials/MFA. Owner UI handoff and Windows acceptance still require parent integration and owner verification.

### Tool names and risks

| Risk | Tool names |
| --- | --- |
| `L0_READ` | `ryze_browser_status`, `ryze_browser_tabs`, `ryze_browser_read_page`, `ryze_browser_download_status`, `ryze_browser_prepare_action` |
| `L1_LOCAL_WRITE` | `ryze_browser_open_session`, `ryze_browser_navigate`, `ryze_browser_type`, `ryze_browser_scroll`, `ryze_browser_screenshot`, `ryze_browser_close_session` |
| `L2_CONTROLLED_EXECUTION` | `ryze_browser_click`, `ryze_browser_press_key`, `ryze_browser_upload_file`, `ryze_browser_submit_form`, `ryze_browser_download_url` |

L2 tools require `context.ownerConfirmed === true`; this alone never replaces the prepared action digest. Prepare the exact execution payload, then reuse the same input with `approvalDigest`. Telegram cannot approve browser actions.

### Owner-private Telegram wiring

Use `/browser status`, `/browser sessions`, or `/browser close <sessionId>` in the authenticated owner's private chat. Groups and foreign users/chats/senders are rejected. The integration must supply the owner's SQLite-backed store and authenticated cancellation callback; no browser text, profile paths or process identities are returned.

```ts
if (isGovernedBrowserTelegramCommand(text)) return handleGovernedBrowserTelegramCommand({ userId: ownerId, ownerScope: `owner:${ownerId}`, text, store: getGovernedBrowserRuntime().store, isPrivate, chatId, senderId, onCancel: sessionId => interruptGovernedBrowserSession(ownerId, sessionId) });
```

## Desktop automation investigation

As of 2026-12-16, arbitrary Windows desktop mouse/keyboard/screenshot operation is **not implemented and unavailable in Ryze**. Browser-level interaction is implemented; desktop applications are not.

Microsoft UI Automation can interact with same-integrity applications without administrator privileges. UIPI prevents lower-integrity automation clients from sending messages/hooks into higher-integrity applications. Microsoft requires a trusted signed UIAccess application installed in a protected directory to bypass cross-integrity restrictions. SendInput is also subject to UIPI and fails when blocked, sometimes without a diagnostic error. A signed UIAccess binary and provisioning would not satisfy the existing per-user/no-admin contract. There is also no Ryze-native broker, foreground-window ownership boundary, secure-desktop exclusion, or independently verified desktop process isolation in this workstream. Ryze therefore honestly reports desktop automation as unavailable rather than adding unsandboxed native input injection.

Official sources:
- [Microsoft: UIAccess, UIPI, and protected installation paths](https://learn.microsoft.com/en-us/previous-versions/windows/it-pro/windows-10/security/threat-protection/security-policy-settings/user-account-control-allow-uiaccess-applications-to-prompt-for-elevation-without-using-the-secure-desktop)
- [Microsoft: SendInput integrity/UIPI restrictions](https://learn.microsoft.com/en-us/win32/api/winuser/nf-winuser-sendinput)
- [CDP Browser: approved download path and events](https://chromedevtools.github.io/devtools-protocol/tot/Browser/)
- [CDP DOM: setFileInputFiles](https://chromedevtools.github.io/devtools-protocol/tot/DOM/)

## Honest acceptance labels

Deterministic policy/store/client tests use fake WebSocket transports and in-memory SQLite. The actual CDP client's framing tests use a local fake WebSocket endpoint, not a remote service. The guarded real Chromium Linux sandbox integration test exercises a local HTTP form, challenge-stop behavior, typed input, form POST, exact approval/no replay, screenshot, download, upload, HTTP loopback-only allowlisting and process cancellation. External hostname resolution is mapped to `NOTFOUND` and an unused local proxy blocks external HTTP traffic. The test seam is guarded by `RYZE_ALLOW_LOOPBACK_BROWSER_FOR_TESTS=true` plus `VITEST_WORKER_ID` or `NODE_ENV=test`; it is not available from a production environment variable alone. Process exit assertions poll `/proc` rather than relying on a fixed sleep.

Absence of a real Chromium-family executable produces an explicit suite skip, not fabricated real-browser evidence. The tested platform is Linux Chromium, not Windows Edge/Chrome. Headless success does not establish owner-visible Windows behavior. The bounded Windows discovery/launch path remains available for the parent/owner to verify with a real browser; Windows Job Object cleanup and hostile-site isolation are not independently verified by this feature. WebRTC/proxy/URL-scheme/local-network bypasses have not been independently audited. Do not use this feature with untrusted sites for privileged accounts.

### WS4 browser and desktop slice — 2026-12-17 continuation

- Added the owner-facing browser configuration doctor (`server/governedBrowserDoctor.ts`) and the owner-private `/browser doctor` command: bounded, advisory report of origin allowlist syntax (invalid entries reported by index/code only, never echoed), executable discovery (Edge/Chrome locations, absolute `RYZE_BROWSER_BINARY` requirement), profile root and test flags. It performs no network access; navigation still fails closed through the runtime policy.
- Added governed read-only desktop window metadata inspection (`server/governedDesktopInspection.ts`): Windows-only, disabled unless `RYZE_DESKTOP_INSPECTION_ENABLED=1`, one fixed bounded PowerShell query (4 s timeout, 64 KB output, 40 entries, sanitized titles). Registered as `ryze_desktop_list_windows` (L0_READ) in the live registry and the Windows OpenCode plugin/permission list.
- Desktop input injection and pixel capture remain unavailable by design (elevation-safe automation requires a signed UIAccess application installed in a protected path; UIPI blocks cross-integrity input). The capability inventory now separates `desktop.window_metadata_inspection` from `browser.desktop_os_automation`.
- Tests: doctor/desktop suite 12/12; browser tools registry 12/12; generator parity tests pass. Full suite and Windows runtime acceptance (owner device) remain as before. Stage 3 remains **INCOMPLETE**.
