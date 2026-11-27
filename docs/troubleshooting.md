# 故障排查

## 插件安装后没有工具

先确认已安装：

```powershell
codex plugin list --marketplace vory-awesome-codex
codex mcp get codex_dev_tools
```

安装或刷新插件后新开一个 Codex 会话，旧会话可能仍缓存旧的工具 schema。

## MCP Server 无法启动

确认 Node 可用：

```powershell
node --version
```

要求 Node.js 20 或更高版本。

进入安装缓存，手动启动检查错误：

```powershell
cd ~/.codex/plugins/cache/vory-awesome-codex/codex-dev-tools/0.2.0
node dist/index.mjs
```

正常情况下会进入 stdio 服务并等待输入。

## 修改源码后行为没变化

重新构建 bundle：

```powershell
cd D:\source\codexOps\codex-dev-tools
npm run build
```

然后移除并重新安装插件：

```powershell
codex plugin remove codex-dev-tools@vory-awesome-codex --json
codex plugin add codex-dev-tools@vory-awesome-codex --json
```

## PATH_OUTSIDE_ROOT

所有 `fs_*` 工具的路径都必须位于传入的 `root` 内。

例如：

```json
{
  "root": "D:\\project",
  "path": "src/index.ts"
}
```

不要传入 `D:\\project` 之外的路径。完全访问模式可以放开宿主权限，但工具自身的 root 约束仍应保留。

## ENCODING_REQUIRED

`fs_replace` 在自动编码模式下检测到文件不是有效 UTF-8，拒绝写入以避免损坏。

如果文件确实是 GBK：

```json
{
  "root": "D:\\project",
  "path": "legacy.txt",
  "old_text": "旧内容",
  "new_text": "新内容",
  "encoding": "gbk"
}
```

## fs_apply_patch 失败

确认 Git 已安装：

```powershell
git --version
```

先使用 `check_only=true` 验证补丁。失败时检查：

- 是否使用了标准 `---`/`+++` 和 `@@` 格式
- 目标文件内容是否与补丁上下文一致
- 路径是否位于 `root` 内

## web_fetch 超时

`timeout_ms` 最大为 30,000ms。响应体卡住时现在会正确返回 `FETCH_TIMEOUT`，而不是一直等待。

如果目标站点需要登录、验证码或 JavaScript 渲染，应使用 Codex 的 Browser/Chrome 工具，而不是 `web_fetch`。

## web_fetch 返回 HTTP_STATUS_ERROR

4xx/5xx 现在会作为错误返回，并附带状态码、最终 URL 和正文摘要。根据状态码检查 URL、权限或目标站点状态。

## 审批提示过多

所有工具默认使用 `prompt` 审批模式。可以在 Codex 完全访问模式中放行，或在 Codex 配置中按插件和工具调整审批策略。
