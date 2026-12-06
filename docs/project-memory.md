

## Current checkpoint — dashboard-only Browser Bridge provisioning — 6 December 2026

The owner reported that the prior package required a manually supplied `%LOCALAPPDATA%\\RyzeFramework\\browser-bridge\\browser_bridge.py`, which was not acceptable for normal dashboard use. The packaged, owner-reviewed `browser_bridge.py` is now included in the source package. The local dashboard can provision the fixed script and pinned Python dependencies, install Playwright Chromium, start the loopback-only Uvicorn process, and stop it. Manual PowerShell/file-copy steps are no longer required for ordinary setup; the command wrappers remain maintenance/recovery fallbacks.

The dashboard controls are owner-authenticated and scoped to the fixed local service. The bridge still accepts only public HTTPS URLs without embedded credentials, rejects private/loopback/link-local/reserved/multicast destinations, returns a bounded response envelope, listens only on `127.0.0.1:8000`, and does not provide generic HTTP, credentials, cookies, CAPTCHA handling, shell execution, generated code, or autonomous promotion. Sandbox evidence: full Vitest 48 files/228 tests, TypeScript check, standalone build, and diff check passed. Target-Windows dashboard provisioning and live Browser Bridge acceptance remain unverified until the owner tests the new package.
