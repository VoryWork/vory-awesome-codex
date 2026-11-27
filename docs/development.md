# 开发与发布

## 初始化

```powershell
git clone https://github.com/VoryWork/vory-awesome-codex.git
cd vory-awesome-codex\codex-dev-tools
npm ci
```

## 常用命令

```powershell
npm run build
```

构建自包含 MCP Server：

```text
dist/index.mjs
```

```powershell
npm run check
```

执行：

- Node 语法检查
- 重新构建 bundle
- MCP smoke tests
- 超时、编码、下载、补丁和边界行为测试

```powershell
npm audit --omit=dev --audit-level=high
```

检查生产依赖漏洞。

## Bundle 说明

插件消费者不会执行 `npm install`，因此发布时必须提交最新的：

```text
codex-dev-tools/dist/index.mjs
```

bundle 由 esbuild 生成，包含 MCP SDK、cheerio、turndown、iconv-lite 等运行依赖。

本地开发修改 `server/` 后，必须重新执行：

```powershell
npm run build
```

## 版本

需要同步以下版本字段：

- `codex-dev-tools/package.json`
- `codex-dev-tools/package-lock.json`
- `codex-dev-tools/.codex-plugin/plugin.json`
- MCP Server 运行时版本（从 `package.json` 动态读取）

`npm run check` 会验证部分版本一致性。

## 发布检查清单

1. `npm ci`
2. `npm run check`
3. `npm audit --omit=dev --audit-level=high`
4. 确认 `dist/index.mjs` 已更新
5. 提交并推送到 `main`
6. 本地刷新插件：

```powershell
codex plugin remove codex-dev-tools@vory-awesome-codex --json
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

7. 新开 Codex 会话验证工具

## 干净安装验证

使用不带 `node_modules` 的 Git clone 安装插件，并确认缓存中的 `dist/index.mjs` 可以独立启动。发布前建议至少验证一次完整安装流程。
