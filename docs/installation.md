# 安装与更新

## 环境要求

- Codex CLI 或 Codex Desktop
- Node.js 20+
- Git
- Windows、macOS 或 Linux

插件使用本地 stdio MCP Server。普通使用者不需要安装 npm 依赖，因为发布包中包含已打包的 `codex-dev-tools/dist/index.mjs`。

## 从 GitHub 安装

```powershell
codex plugin marketplace add VoryWork/vory-awesome-codex --ref main
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

也可以使用完整 URL：

```powershell
codex plugin marketplace add https://github.com/VoryWork/vory-awesome-codex.git --ref main
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

安装完成后新开一个 Codex 会话，让插件工具和 skill 被重新加载。

## 从本地仓库安装

```powershell
git clone https://github.com/VoryWork/vory-awesome-codex.git
cd vory-awesome-codex

codex plugin marketplace add .
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

注意 marketplace 文件位于仓库根目录：

```text
.agents/plugins/marketplace.json
```

因此必须添加仓库根目录，而不是只添加 `codex-dev-tools` 子目录。

## 验证安装

```powershell
codex plugin list --marketplace vory-awesome-codex
codex mcp get codex_dev_tools
```

应该能看到插件版本和 MCP Server 配置。重点检查：

```text
args: ["./dist/index.mjs"]
cwd:  <plugin cache>/./
```

## 新开会话

安装或更新后，已有会话可能继续使用旧工具 schema。建议：

1. 关闭当前 Codex 会话
2. 新建会话
3. 在新会话中让 Codex 使用 `fs_read` 或 `web_fetch`

## 更新

如果只是源码或插件更新：

```powershell
cd D:\source\codexOps\codex-dev-tools
npm run build

codex plugin remove codex-dev-tools@vory-awesome-codex --json
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

如果 marketplace 本身有更新：

```powershell
codex plugin marketplace remove vory-awesome-codex --json
codex plugin marketplace add VoryWork/vory-awesome-codex --ref main
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

## 卸载

```powershell
codex plugin remove codex-dev-tools@vory-awesome-codex --json
codex plugin marketplace remove vory-awesome-codex --json
```

## 安装缓存

```text
~/.codex/plugins/cache/vory-awesome-codex/codex-dev-tools/<version>/
```

缓存目录应同时包含：

```text
dist/index.mjs
package.json
.mcp.json
```

即使缓存中没有 `node_modules`，打包后的 MCP Server 仍应可以启动。
