# Owner capability review sources — 2 December 2026

## MemPalace
- https://github.com/MemPalace/mempalace
  - Official repository describes verbatim source retention, semantic search, temporal knowledge graph backed by SQLite, multiple storage backends, MCP tools, isolated Python/embedding/runtime dependencies, and local persistence.
  - It supports ChromaDB by default and optional exact/vector backends; it has its own namespaces and MCP write/read operations.

## SQLite
- https://www.sqlite.org/wal.html
  - WAL improves local reader/writer concurrency but requires all processes on the same host, adds WAL/SHM/checkpoint handling, and permits one writer at a time.
- https://www.sqlite.org/backup.html
  - Online Backup API creates a consistent snapshot of a running database without holding a shared lock for the full copy.

## Controlled skill evolution
- https://github.com/unisone/self-improving-skills
  - Observe → Inspect → Amend → Evaluate loop; logs skill use/outcomes/feedback, backs up amendments, supports explicit evaluation and rollback. Reference process only; Claude Code-specific.
- https://github.com/OpenHands/software-agent-sdk
  - Modular Python/TypeScript/REST agent SDK with agents, tools, workspaces, events, server API, skills/plugins, and examples including terminal/file editor tools. Reference architecture; not a drop-in Ryze permission model.
- https://github.com/SWE-agent/SWE-agent
  - Mature GitHub issue/code agent; configurable and high-agency, but the project warns mini-SWE-agent is now the recommended simpler successor.
- https://github.com/SWE-agent/mini-swe-agent
  - Minimal coding agent with linear history, subprocess actions, and local/containerized environments. Useful isolated coding-worker reference; its bash-centric model is not a Ryze production permission boundary.

## Browser control
- https://playwright.dev/docs/auth
  - Browser contexts isolate sessions; saved auth state may contain cookies/headers capable of impersonation and must not be committed.
- https://playwright.dev/docs/test-use-options
  - Contexts support base URL, storage state, explicit browser permissions, proxy, downloads, offline mode, and network controls.
- https://github.com/browser-use/browser-use
  - Browser agent supports domain allowlists, fresh/persistent profiles, secret typing, downloads and custom actions; warns that restrictions are not a complete sandbox and local debugging/live-view links can expose control.

## GitHub
- https://docs.github.com/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens
  - Fine-grained tokens use endpoint-specific permissions; GitHub exposes required permissions in an `X-Accepted-GitHub-Permissions` response header.
- https://docs.github.com/en/apps/creating-github-apps/registering-github-app/choosing-permissions-for-a-github-app
  - GitHub Apps use explicit permissions and can be installed with scoped access; use least privilege.
- https://github.com/github/github-mcp-server
  - Official MCP server supports toolsets, individual tool allowlists, and read-only mode that suppresses write tools even if requested.
- https://docs.github.com/en/copilot/concepts/customizations/mcp
  - GitHub documents GitHub MCP configuration and emphasizes enabling only needed toolsets; default contexts are scoped and GitHub MCP can run locally in MCP-compatible clients.
