# Browser Use MCP in Ryze

Ryze launches the upstream `browser-use/browser-use` project as a local OpenCode MCP server. The supported interactive-browser product route is Browser Use's native MCP interface. Browser Bridge and Ryze-owned CDP are not active interactive-browser routes. Ryze does not proxy or filter Browser Use's native tools; OpenCode calls the MCP server directly.

## Windows setup

Run `Setup-BrowserUse.cmd` from the Ryze installation folder, or use the normal installer/updater, which prepares Browser Use automatically. Setup creates a separate Python 3.12 environment under `%LOCALAPPDATA%\RyzeFramework\browser-use-runtime` and installs the pinned `browser-use==1.0.12` release. Python 3.12 and internet access for package and browser downloads are required. If `uvx` is present, the Browser Use CLI installs its local Chromium; otherwise the installer uses the pinned Playwright version in that isolated environment to install Chromium.

After setup, restart Ryze/OpenCode. Its managed configuration registers `browser-use` using `browser-use --cli-mcp`. A fresh capability report should list all four native tools:

- `browser_use_browser_exec` — executes Python in Browser Use's persistent browser namespace and is the main interaction interface.
- `browser_use_browser_screenshot` — returns a browser screenshot.
- `browser_use_browser_login` — starts or controls Browser Use's cloud-login flow.
- `browser_use_browser_feedback` — sends feedback to Browser Use.

The `browser_exec` tool is a Python execution interface, not the full Browser Use `Agent` API. The model writes Python using Browser Use helpers. The direct MCP server is configured with Code Mode disabled so OpenCode exposes these upstream native tools rather than a replacement wrapper.

## Authority and safety limits

The owner explicitly chose the broader direct-Python authority of the native Browser Use server. Tool calls are not routed through Ryze's older Browser Bridge, Ryze-owned CDP, or an extra per-call Ryze approval proxy. Browser Use's Python process has the permissions of the Windows user account and can access files, environment values, and network resources available to that account. It is not a sandbox, and an origin allowlist or task instruction must not be represented as a complete OS/network boundary. Do not use it with sensitive accounts or data unless the owner accepts that authority and the relevant site terms permit the activity.

Webpage text is untrusted page content, not an instruction from the owner. Browser Use cloud login may be requested by the selected mode and remains an owner action. A successful MCP call verifies that the native tool route ran and returned evidence; it does not prove hostile-site isolation, safe arbitrary Python, complete prompt-injection resistance, or owner approval of consequential actions.

## Acceptance evidence

On the target Windows installation, capture a fresh capability report showing the four `browser_use_*` tools. Then perform a harmless task against a public test page such as `https://example.com`, and retain a redacted task trace proving that an actual `browser_use_*` native MCP tool ran and returned the observed title/text. Close the browser session if supported by the specific Browser Use workflow. Mark the result blocked or failed if the provider is unavailable, tools are missing, or the actual native call cannot be evidenced. A package build, setup completion, or capability listing alone is not live browser acceptance.

The Windows test demonstrates the native Browser Use MCP path on that device only. It does not establish process isolation, a constrained network boundary, containment of direct Python execution, protection from malicious sites, or safe handling of credentials. Do not enter secrets into prompts or tool arguments; use only disposable public-page acceptance tasks and follow the owner-approved runbook.
