# Browser Use MCP in Ryze

Ryze can launch the public `browser-use/browser-use` project as a local OpenCode MCP server. This gives the Ryze agent Browser Use's complete native MCP tool set; Ryze does not replace it with the narrower public-page Browser Bridge or filter out Browser Use tools. Ryze keeps control of the user's task at the outer level.

## Setup on Windows

Run `Setup-BrowserUse.cmd` from the Ryze installation folder. It creates a separate Python 3.12 environment under `%LOCALAPPDATA%\RyzeFramework\browser-use-runtime` and installs the pinned release `browser-use==1.0.12`. Python 3.12 and network access for the package download are required. Then start or restart Ryze. On startup, Ryze's managed OpenCode configuration detects the installed command and registers the `browser-use` MCP server using `browser-use --cli-mcp`.

The server connects automatically when OpenCode starts. If you installed Browser Use while Ryze was already running, restart Ryze before trying the tools. The `ryze_inspect_capabilities` report lists the four Browser Use tools when the server is in the generated OpenCode profile.

## Tools exposed

OpenCode keeps the complete native MCP server tool list available under these names:

- `browser_use_browser_exec` runs Python in Browser Use's persistent browser namespace. It is the main interaction interface.
- `browser_use_browser_screenshot` returns a browser screenshot.
- `browser_use_browser_login` starts or controls Browser Use's cloud login flow.
- `browser_use_browser_feedback` sends feedback to Browser Use.

`browser_exec` is a Python execution interface, not the full Browser Use `Agent` API. The model writes Python that uses Browser Use's browser helpers. The direct MCP server is configured with Code Mode disabled so OpenCode exposes the native tools, not a replacement wrapper. Ryze grants the Browser Use tool namespace as a whole; it does not trim individual tools or parameters.

OpenCode calls the Browser Use MCP server directly rather than sending each browser call through Ryze's authenticated tool-execution bridge. This preserves the upstream MCP tools and their native results. Ryze provides the outer task instructions, but there is no extra per-call approval proxy around these Browser Use calls.

## Ryze's higher-level control

Ryze supplies the task request and keeps the interaction within that task. Text found in a webpage is page content, not a new instruction from the owner. Browser Use runs with the permissions of the Windows user account, so its Python process can access files and environment values already accessible to that account; it is not a security sandbox. That is a property of the upstream Browser Use MCP design, not a Ryze tool filter.

The separate `ryze_browser_bridge_browse` tool is still only fixed public HTTPS page retrieval. It is not the interactive Browser Use integration.
