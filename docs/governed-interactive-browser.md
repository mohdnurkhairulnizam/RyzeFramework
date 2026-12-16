# Governed interactive browser — WS4 implementation contract

Ryze implements real Chromium-family browser control through the Chrome DevTools Protocol (CDP). It does not extend or replace the existing public-HTTPS Browser Bridge retrieval recipe. Microsoft Edge and Chrome/Chromium share Chromium's CDP.

## Security boundary

External navigation is HTTPS-only and rejects private, loopback, link-local, metadata, unspecified, multicast, documentation/reserved addresses. DNS answers are checked; the browser's own later DNS resolution cannot be pinned by this Node client. Form submission, clicks (including submit controls and arbitrary JavaScript side effects), Enter, uploads, and downloads require both the existing OpenCode L2 bridge approval and a separately persisted, exact browser action digest. A first action returns confirmation-required before dispatch. Prepare is read-only/local metadata only. Successful sensitive actions are not replayed; uncertain/interrupted actions remain non-executable. Typed text is not persisted in action audit records.

Dedicated browser profiles are under `%LOCALAPPDATA%\RyzeFramework\browser` (or the home directory on Linux). CDP binds to 127.0.0.1 and uses an OS-assigned debugging port. Only the generated profile and a fixed argument list are used. No arbitrary CDP or JavaScript tool is exposed. Desktop input is not injected into other applications.

This is not a hostile-site network/OS sandbox: Chromium has the Ryze user's existing privileges and may run website JavaScript, local/session storage, or network requests. Sensitive UI actions are approval-gated, but a malicious site can independently initiate requests; do not use this feature with untrusted sites for privileged accounts. WebRTC/proxy/URL scheme/local network bypasses have not been independently audited. Secrets should not be typed into pages. CAPTCHA, MFA, and anti-bot controls are not bypassed.

The test-only local HTTP loopback allowance is active only when `RYZE_ALLOW_LOOPBACK_BROWSER_FOR_TESTS=true` and `VITEST_WORKER_ID` is present or `NODE_ENV=test` (mirroring the existing research test seam). It cannot be enabled in a production build by an environment variable alone.

## Desktop automation investigation

As of 2026-12-16, arbitrary Windows desktop mouse/keyboard/screenshot operation is **not implemented and unavailable in Ryze**. Browser-level interaction is implemented; desktop applications are not.

Microsoft UI Automation can interact with same-integrity applications without administrator privileges. UIPI prevents lower-integrity automation clients from sending messages/hooks into higher-integrity applications. Microsoft requires a trusted signed UIAccess application installed in a protected directory to bypass cross-integrity restrictions. SendInput is also subject to UIPI and fails when blocked, sometimes without a diagnostic error. A signed UIAccess binary and provisioning would not satisfy the existing per-user/no-admin contract. There is also no Ryze-native broker, foreground-window ownership boundary, secure-desktop exclusion, or independently verified desktop process isolation in this workstream. Ryze therefore honestly reports desktop automation as unavailable rather than adding unsandboxed native input injection.

Official sources:
- [Microsoft: UIAccess, UIPI, and protected installation paths](https://learn.microsoft.com/en-us/previous-versions/windows/it-pro/windows-10/security/threat-protection/security-policy-settings/user-account-control-allow-uiaccess-applications-to-prompt-for-elevation-without-using-the-secure-desktop)
- [Microsoft: SendInput integrity/UIPI restrictions](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput)
- [CDP Browser: approved download path and events](https://chromedevtools.github.io/devtools-protocol/tot/Browser/)
- [CDP DOM: setFileInputFiles](https://chromedevtools.github.io/devtools-protocol/tot/DOM/)

## Honest acceptance labels

Deterministic policy/store/client tests use fake WebSocket transports. A real Chromium Linux sandbox integration test exercises a local HTTP form and JavaScript DOM, typed input, form POST, screenshot, download, upload, and cancellation. It is not a Windows owner acceptance. The bounded Windows test discovers Edge/Chrome, starts headless Edge if available, and navigates to a local test page; absence of Edge/Chrome is an explicit skip.
