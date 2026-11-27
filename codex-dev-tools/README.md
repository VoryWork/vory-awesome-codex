# Codex Dev Tools

Structured filesystem and web tools exposed as a Codex plugin with a bundled stdio MCP server.

> 项目总览、完整文档和安装说明见仓库根目录 [README.md](../README.md)。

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

## Requirements

- Codex CLI or Codex desktop with plugin support.
- Node.js 20 or newer available as `node` on `PATH`.
- Git when installing from a Git-hosted marketplace.

Consumers do not need to run `npm install`. The distributable `dist/index.mjs` is bundled with the MCP server dependencies.

## Install

### From a Git marketplace

Use the repository root, not the `codex-dev-tools` subfolder, because the marketplace file lives at `.agents/plugins/marketplace.json`.

```powershell
codex plugin marketplace add <owner>/<repo> --ref main
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

HTTPS and SSH Git URLs are also supported:

```powershell
codex plugin marketplace add https://github.com/<owner>/<repo>.git --ref main
codex plugin marketplace add git@github.com:<owner>/<repo>.git --ref main
```

### From a local clone

```powershell
git clone <repo-url> codexOps
cd codexOps
codex plugin marketplace add .
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

### Verify

```powershell
codex plugin list --marketplace vory-awesome-codex
codex mcp get codex_dev_tools
```

`codex mcp get` should show:

```text
cwd:  <installed plugin cache>/./
args: ["./dist/index.mjs"]
```

Start a new Codex chat after installing so the plugin tools and skills are loaded.

Installed cache:

```text
~/.codex/plugins/cache/vory-awesome-codex/codex-dev-tools/<version>/
```

The routing skill is installed at:

```text
~/.codex/skills/codex-dev-tools-routing/SKILL.md
```

## Refresh After Source Changes

Rebuild the bundle before reinstalling:

```powershell
cd D:\source\codexOps\codex-dev-tools
npm run build
codex plugin remove codex-dev-tools@vory-awesome-codex --json
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

## Development

```powershell
cd D:\source\codexOps\codex-dev-tools
npm ci
npm run build
npm run check
npm audit --omit=dev --audit-level=high
```

`npm run check` validates the source files, rebuilds `dist/index.mjs`, and runs the MCP smoke tests.

## Source Layout

```text
codex-dev-tools/
├── .codex-plugin/plugin.json
├── .mcp.json
├── dist/
│   └── index.mjs          # committed, self-contained MCP bundle
├── scripts/
│   └── build.mjs
├── server/
│   ├── fs-tools.mjs
│   ├── index.mjs
│   ├── package-info.mjs
│   └── web-tools.mjs
├── skills/tool-routing/SKILL.md
└── tests/smoke.mjs
```
