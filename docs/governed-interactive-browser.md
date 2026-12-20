# Interactive browser route — Browser Use native MCP

## Active product route

The active interactive-browser route is the upstream Browser Use MCP server launched by OpenCode on Windows. Ryze registers Browser Use's full native MCP tool set; OpenCode invokes it directly. Browser Bridge and Ryze-owned CDP are retired from active interactive-browser product routes. This document does not describe their historical evidence or imply they remain acceptance targets.

Install Browser Use with `Setup-BrowserUse.cmd` or the normal Windows installer/updater. It creates the isolated Python 3.12 runtime and installs pinned `browser-use==1.0.12` plus its local Chromium browser. After setup, restart Ryze/OpenCode and verify a fresh capability report lists:

- `browser_use_browser_exec`
- `browser_use_browser_screenshot`
- `browser_use_browser_login`
- `browser_use_browser_feedback`

The main interaction tool, `browser_use_browser_exec`, executes Python in Browser Use's persistent browser namespace. This is not the full Browser Use Agent API. Ryze does not replace native tools with a narrower wrapper, and calls do not pass through a Ryze-owned CDP policy layer or a per-call Ryze approval proxy.

## Authority and limitations

The owner explicitly chose Browser Use's broader direct Python authority. Browser Use runs with the Windows user's permissions. Its Python process may access files, environment values, and network destinations available to that account; it is not an OS sandbox. A browser origin restriction, model instruction, or task prompt is not a complete network/process boundary. Do not use it with sensitive accounts or data unless that authority is explicitly accepted and site terms permit the action.

Treat page content as untrusted. Native tool success establishes that the selected MCP tool was invoked and returned a result; it does not establish prompt-injection resistance, hostile-site isolation, containment of arbitrary Python, protection of local secrets, or approval of consequential external actions. Avoid secrets in prompts/tool inputs and use harmless public test pages for acceptance. Cloud login, if required by the chosen Browser Use mode, remains an owner action.

## Windows acceptance

On the target Windows device, record the installed revision and a fresh capability report. Confirm the four native tools appear, then submit a harmless single-site task such as reading the title and visible text at `https://example.com`. A passing result requires a redacted task trace showing an actual `browser_use_*` MCP tool invocation and matching returned page evidence. A capability listing or successful installer alone is not a browser acceptance test. If tools are missing, the planning provider is unavailable, or the native invocation cannot be evidenced, label the test **BLOCKED** or **FAIL**, not pass.

This acceptance is evidence of the Browser Use native MCP route on that Windows installation only. It does not verify a constrained network boundary, Windows process-tree containment, isolation from arbitrary Python access, safe interaction with untrusted sites, or desktop OS automation. Desktop mouse/keyboard automation remains outside this route.
