# 工具参考

## fs_read

流式读取文本文件。

主要参数：

| 参数 | 说明 |
|---|---|
| `root` | 必填，绝对工作区路径 |
| `path` | 相对 `root` 的文件路径，或 `root` 内的绝对路径 |
| `start_line` | 起始行，1-based |
| `end_line` | 结束行，1-based |
| `max_lines` | 单次最多返回行数，默认 200 |
| `max_bytes` | 单次最多返回字节数，默认 1,000,000 |
| `encoding` | 默认 `auto` |

行为：

- 首次读取显示 `Encoding` 和 `SHA-256`
- 文件未变化时，连续读取省略这两个字段
- 文件变化后重新显示
- 越界、反向行范围、最大行数、最大字节数会返回 `Note` 提醒
- 自动识别 UTF-8 BOM、UTF-16 LE/BE BOM
- 无法识别为 UTF-8 时标记为 `utf-8-replacement`

## fs_write

原子写入文本文件。

主要参数：

| 参数 | 说明 |
|---|---|
| `root` | 必填，绝对工作区路径 |
| `path` | 目标文件 |
| `content` | 完整文件内容 |
| `overwrite` | 是否允许覆盖，默认 `false` |
| `create_parents` | 是否创建父目录，默认 `true` |
| `backup` | 是否创建时间戳备份，默认 `false` |
| `encoding` | 输出编码，默认 `utf-8` |

## fs_replace

精确文本替换。

主要参数：

| 参数 | 说明 |
|---|---|
| `root` | 必填 |
| `path` | 目标文件 |
| `old_text` | 待查找文本 |
| `new_text` | 替换文本 |
| `expected_occurrences` | 期望出现次数，或 `all` |
| `encoding` | 默认 `auto` |

当 `encoding=auto` 且文件不是有效 UTF-8 时，会返回 `ENCODING_REQUIRED`，防止把 GBK 等文件静默转成 UTF-8 并损坏内容。此时应显式传入正确编码。

## fs_apply_patch

验证并应用 unified diff。

主要参数：

| 参数 | 说明 |
|---|---|
| `root` | 必填 |
| `patch` | 标准 unified diff，必须包含 `---`/`+++` 和 `@@` |
| `check_only` | 只验证不应用 |

建议工作流：

1. 先 `check_only=true`
2. 检查返回结果
3. 再 `check_only=false`

该工具依赖本机 `git` 命令，但目标目录不必是 Git 仓库。

## fs_list

列出目录内容。

主要参数：

| 参数 | 说明 |
|---|---|
| `root` | 必填 |
| `path` | 目录路径，默认 `.` |
| `recursive` | 是否递归，默认 `false` |
| `max_depth` | 最大深度，默认 3 |
| `include_hidden` | 是否包含点文件，默认 `false` |
| `max_entries` | 最大条目数，默认 2000 |
| `exclude` | 排除的文件或目录名 |

输出为 PowerShell 风格的 `Mode / Length / LastWriteTime / Name` 列。

## web_fetch

抓取 HTTP(S) 页面。

主要参数：

| 参数 | 说明 |
|---|---|
| `url` | HTTP 或 HTTPS URL |
| `format` | `markdown` 或 `text` |
| `max_chars` | 最大返回字符数 |
| `include_links` | 是否包含链接 |
| `timeout_ms` | 请求超时，1,000–30,000ms |

成功响应会包含：

- HTTP 状态码
- 最终 URL
- 标题
- Markdown 或纯文本内容
- 可选链接列表

HTTP 4xx/5xx 会返回 `HTTP_STATUS_ERROR`，并包含正文摘要。网络失败和超时会分别返回 `FETCH_FAILED` 或 `FETCH_TIMEOUT`。
