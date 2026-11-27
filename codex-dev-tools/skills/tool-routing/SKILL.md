---
name: tool-routing
description: Route web page reading and local file inspection or editing through structured tools instead of shell commands. Use when a task requires fetching a public URL, reading source files, listing directories, writing files, replacing exact text, or applying code patches.
---

# Structured Tool Routing

Use the plugin's MCP tools whenever they fit. They provide bounded I/O, structured errors, atomic writes, and safer edits than shell text manipulation.

## Web

- For a known public HTTP(S) URL, call `web_fetch` first.
- Use Tavily search or extract when the URL is unknown, the page is blocked, or search snippets are needed.
- Use Browser/Chrome for localhost, authenticated pages, JavaScript-heavy interaction, clicking, or screenshots.
- Do not use PowerShell `Invoke-WebRequest`, `curl`, or headless Chrome as the first choice.

## Files

- Pass the current workspace as an absolute `root` to every `fs_*` call.
- Read before editing.
- Use `fs_read` instead of `Get-Content`, `cat`, or `type`.
- Use `fs_write` instead of shell redirection or `Set-Content`.
- Use `fs_replace` when the edit is exact and small.
- Use `fs_apply_patch` for multi-line or multi-file code changes. Supply a unified diff with `---`/`+++` headers and `@@` hunks.
- Use `fs_list` when directory structure and metadata matter.

## Shell

Use the shell only for executing programs, tests, builds, Git operations, package managers, and system tasks. Never use shell string concatenation to modify source files when a structured file tool is available.

If a structured tool fails, inspect its structured error before falling back. Do not silently switch to a less safe shell workaround.
