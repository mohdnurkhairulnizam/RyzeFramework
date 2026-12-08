# ECC catalog source snapshot

This repository's read-only ECC catalog metadata was generated from the official upstream repository:

- Repository: <https://github.com/affaan-m/ECC>
- Pinned commit: `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`
- Catalog snapshot module: `server/eccCatalogSnapshot.ts`

The generated snapshot indexes metadata only. It does not vendor, install, or execute upstream code. The indexed inventory includes 328 `SKILL.md` skill definitions, 72 agents, 99 command definitions, 121 rules, 3 contexts, 8 hook/config entries, 10 OpenCode tools, 24 runtime components, 6 integration artifacts, 2 plugin manifests, 1 MCP configuration, 1 memory/learning artifact, and 5 high-level feature overviews.

Each item retains its source path, GitHub permalink pinned to the commit above, and SHA-256 of its source file (or derived overview descriptor). Descriptions are catalog summaries. Only declarative entries are eligible to become owner-approved read-only guidance; items declaring external tools, hooks, integrations, plugins, MCP, or runtime components are marked `adapter_required` or `catalog_only`. No tool permissions, shell execution, network access, or autonomous activation is granted by catalog membership.

Public API catalog data remains a separate vendored Markdown snapshot at `docs/vendor/public-apis/README.md`. Its records are discovery metadata only and require a fixed, provider-specific adapter and a separate owner review before any external call.
