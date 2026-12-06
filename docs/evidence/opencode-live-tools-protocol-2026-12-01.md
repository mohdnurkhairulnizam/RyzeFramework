# OpenCode live-tool protocol evidence

**Record date:** 1 December 2026

The live integration targets the pinned `@opencode/cli` 2.3.0 API. The implementation uses the documented ordered permission rules, a server plugin with `ctx.tool.transform`, executable plugin tools, and the tool execution cancellation signal.

The following official sources were consulted:

- [1]: https://opencode.ai/docs/permissions/ "OpenCode permissions"
- [2]: https://opencode.ai/docs/build/plugins/server/ "OpenCode server plugins"
- [3]: https://opencode.ai/docs/build/plugins/ "OpenCode plugins"
- [4]: https://opencode.ai/docs/api "OpenCode API"
- [5]: https://opencode.ai/docs/config/ "OpenCode configuration"
- [6]: https://opencode.ai/docs/tools/ "OpenCode tools"
- [7]: https://opencode.ai/changelog/v2.3.0 "OpenCode 2.3.0 changelog"

The sources support the selected integration shape only. They do not constitute acceptance of Ryze's target-Windows runtime. Target-Windows plugin loading, bridge authentication, owner-scoped tool execution, and generated-note persistence still require an actual run on the intended computer.
