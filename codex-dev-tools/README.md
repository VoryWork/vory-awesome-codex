# Codex Dev Tools

Structured filesystem and web tools exposed as a Codex plugin with a bundled stdio MCP server.

> The earlier `Connection for host ID local not found` crash came from the local-marketplace plugin-detail flow used during setup. Install and refresh this plugin only with the CLI commands below; do not open the plugin detail page as part of the install flow.

## Tools

| Tool | Purpose |
|---|---|
| `fs_read` | Stream text with line ranges, encoding detection, size limits, binary detection, boundary notices, and compact encoding/SHA-256 metadata. |
| `fs_write` | Atomic writes with overwrite protection, parent creation, and optional backups. |
| `fs_replace` | Exact replacement guarded by expected occurrence count. |
| `fs_apply_patch` | Validate and apply unified diffs with `git apply`. |
| `fs_list` | Structured recursive directory listing. |
| `web_fetch` | Fetch public HTTP(S) pages as Markdown or text with status, final URL, links, and structured HTTP errors. |

Every filesystem call requires an absolute `root`; all paths are confined to it.

Successful tool calls return compact Markdown or plain text instead of pretty-printed JSON. Structured metadata is intentionally omitted so routine reads, listings, and writes consume fewer tokens. `fs_read` streams files, returns a fenced Markdown code block with line-range and continuation hints, and returns at most 200 lines by default. Encoding and SHA-256 are shown on the first read and again only when the file changes; unchanged repeated reads omit them. Boundary conditions are reported as inline notes. `fs_list` renders PowerShell-style `Mode / Length / LastWriteTime / Name` columns; failures return a Markdown error section with details.

All MCP tools default to `prompt` approval mode. Full-access mode can bypass these prompts; normal modes require explicit approval.

## Plugin Install

The source and marketplace stay in the workspace:

```text
D:\source\codexOps
├── .agents\plugins\marketplace.json
└── codex-dev-tools\
```

Register the local marketplace and install the plugin through the CLI:

```powershell
codex plugin marketplace add D:\source\codexOps
codex plugin add codex-dev-tools@codex-ops-local --json
```

Verify the plugin and its bundled MCP server:

```powershell
codex plugin list --marketplace codex-ops-local
codex mcp get codex_dev_tools
```

Installed cache:

```text
~/.codex/plugins/cache/codex-ops-local/codex-dev-tools/<version>/
```

The routing skill is installed at:

```text
~/.codex/skills/codex-dev-tools-routing/SKILL.md
```

Restart Codex or start a new chat after installing or refreshing the plugin.

## Refresh After Source Changes

```powershell
codex plugin remove codex-dev-tools@codex-ops-local --json
codex plugin add codex-dev-tools@codex-ops-local --json
```

## Verify

```powershell
cd D:\source\codexOps\codex-dev-tools
npm run check
npm audit --omit=dev --audit-level=high
```

## Source Layout

```text
codex-dev-tools/
├── .codex-plugin/plugin.json
├── .mcp.json
├── server/
│   ├── fs-tools.mjs
│   ├── index.mjs
│   ├── package-info.mjs
│   └── web-tools.mjs
├── skills/tool-routing/SKILL.md
└── tests/smoke.mjs
```