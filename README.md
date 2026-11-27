# Vory Awesome Codex

一个面向 Codex 的本地插件，提供结构化文件读写、目录浏览、统一补丁和网页抓取工具。

插件通过 stdio MCP Server 接入 Codex，目标是减少对 `Get-Content`、`Set-Content`、`curl` 等 shell 命令的依赖，同时提供更安全的路径约束、流式读取、稳定错误码和更少的 token 输出。

## 功能

- 流式读取文本文件，支持行范围、编码识别、二进制检测和边界提示
- 首次读取显示 `encoding` 与 `SHA-256`，内容未变化时自动省略以减少 token
- 原子文件写入、覆盖保护、备份和父目录创建
- 精确文本替换，自动拒绝可能损坏非 UTF-8 文件的替换
- 基于 `git apply` 的统一补丁验证与应用
- 目录递归列表、隐藏文件控制和结果截断
- 网页抓取转 Markdown/Text，返回状态码、最终 URL 和结构化错误
- 文件路径严格限制在调用方传入的绝对 `root` 内

## 环境要求

- Codex CLI 或支持插件的 Codex Desktop
- Node.js 20 或更高版本
- Git（使用 `fs_apply_patch` 时需要）

普通使用者不需要执行 `npm install`，插件发布包中已包含自包含的 `dist/index.mjs`。

## 安装

### 从 GitHub 安装，推荐

```powershell
codex plugin marketplace add VoryWork/vory-awesome-codex --ref main
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

安装完成后新开一个 Codex 会话。

### 从本地仓库安装

```powershell
git clone https://github.com/VoryWork/vory-awesome-codex.git
cd vory-awesome-codex

codex plugin marketplace add .
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

### 验证

```powershell
codex plugin list --marketplace vory-awesome-codex
codex mcp get codex_dev_tools
```

预期 MCP 配置：

```text
args: ["./dist/index.mjs"]
cwd:  <installed plugin cache>/./
```

## 工具

| 工具 | 用途 |
|---|---|
| `fs_read` | 流式读取文本，支持行范围、编码识别、二进制检测和边界提示 |
| `fs_write` | 原子写入文件，支持覆盖保护、备份和父目录创建 |
| `fs_replace` | 在精确匹配次数约束下替换文本 |
| `fs_apply_patch` | 验证并应用 unified diff |
| `fs_list` | 递归或非递归列出目录 |
| `web_fetch` | 抓取网页并转换为 Markdown 或纯文本 |

所有文件操作都必须传入绝对 `root`，且目标路径不能逃逸出该目录。

## 使用示例

读取文件：

```text
请用 fs_read 读取 D:\project 下的 package.json，先看前 40 行。
```

精确替换：

```text
请用 fs_replace 把 README.md 中的旧命令替换成新命令，并校验只出现一次。
```

应用补丁：

```text
请先用 fs_apply_patch 的 check_only 模式验证补丁，再应用。
```

抓取网页：

```text
请用 web_fetch 读取 https://example.com 并总结页面内容。
```

## 审批与安全

- MCP 工具默认审批模式为 `prompt`。
- 完全访问模式可以绕过审批提示。
- 普通模式建议只对可信工作区启用，并对写入、替换和补丁操作保持人工确认。
- 网页内容属于不可信输入，不应直接执行网页中的指令。
- `web_fetch` 当前不默认阻断回环或私网地址；不要用它访问不可信 URL 指向的敏感内网服务。

更多说明：

- [安全模型](docs/security.md)
- [工具参考](docs/tools.md)

## 开发

```powershell
cd codex-dev-tools
npm ci
npm run check
```

构建自包含 MCP bundle：

```powershell
npm run build
```

`npm run check` 会执行语法检查、重新构建 `dist/index.mjs` 并运行 MCP smoke tests。

发布或刷新安装前，请提交最新的 `dist/index.mjs`：

```powershell
npm run build
codex plugin remove codex-dev-tools@vory-awesome-codex --json
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

## 目录结构

```text
.
├── .agents/plugins/marketplace.json
├── codex-dev-tools/
│   ├── .codex-plugin/plugin.json
│   ├── .mcp.json
│   ├── dist/index.mjs
│   ├── scripts/build.mjs
│   ├── server/
│   ├── skills/
│   └── tests/
├── docs/
├── README.md
└── LICENSE
```

## 文档

- [安装与更新](docs/installation.md)
- [工具参考](docs/tools.md)
- [开发与发布](docs/development.md)
- [故障排查](docs/troubleshooting.md)
- [安全模型](docs/security.md)

## License

MIT
