#!/usr/bin/env node
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as z from 'zod/v4';
import {
  readTextFile,
  writeTextFile,
  replaceText,
  applyPatch,
  listDirectory,
  ToolError
} from './fs-tools.mjs';
import { fetchWebPage } from './web-tools.mjs';
import { PACKAGE_NAME, VERSION } from './package-info.mjs';

const server = new McpServer(
  {
    name: PACKAGE_NAME,
    version: VERSION
  },
  {
    instructions:
      'Use these tools for structured web and filesystem work. Prefer web_fetch over shell-based HTTP clients and browser automation for static public pages. Prefer fs_read, fs_write, fs_replace, and fs_apply_patch over shell commands for file content and edits. Use the shell only to execute programs, tests, builds, Git operations, and system tasks. All filesystem operations are confined to the absolute root passed by the caller.'
  }
);

function textResult(text) {
  return {
    content: [{ type: 'text', text }]
  };
}

function formatLocalTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const languageByExtension = new Map([
  ['.js', 'js'], ['.mjs', 'js'], ['.cjs', 'js'],
  ['.jsx', 'jsx'], ['.ts', 'ts'], ['.tsx', 'tsx'],
  ['.json', 'json'], ['.md', 'markdown'], ['.ps1', 'powershell'],
  ['.py', 'python'], ['.sh', 'bash'], ['.bash', 'bash'],
  ['.yml', 'yaml'], ['.yaml', 'yaml'], ['.toml', 'toml'],
  ['.xml', 'xml'], ['.svg', 'xml'], ['.html', 'html'], ['.htm', 'html'],
  ['.css', 'css'], ['.scss', 'scss'], ['.sql', 'sql'], ['.go', 'go'],
  ['.rs', 'rust'], ['.java', 'java'], ['.cs', 'csharp'], ['.c', 'c'],
  ['.h', 'c'], ['.cpp', 'cpp'], ['.cc', 'cpp'], ['.hpp', 'cpp'],
  ['.bat', 'batch'], ['.cmd', 'batch'], ['.ini', 'ini'], ['.env', 'dotenv']
]);

function markdownCodeFence(content, language) {
  const backtickRuns = content.match(/`+/g) ?? [];
  const longestRun = backtickRuns.reduce((longest, run) => Math.max(longest, run.length), 0);
  const fence = '`'.repeat(Math.max(3, longestRun + 1));
  return `${fence}${language}\n${content}\n${fence}`;
}

const readMetadataCache = new Map();

function shouldShowReadMetadata(payload) {
  const current = `${payload.encoding ?? 'binary'}\0${payload.sha256}`;
  if (readMetadataCache.get(payload.path) === current) return false;
  readMetadataCache.set(payload.path, current);
  return true;
}

function renderReadResult(payload) {
  const lines = [];
  const showMetadata = shouldShowReadMetadata(payload);

  if (payload.is_binary) {
    lines.push(`**Binary file:** ${payload.path}`);
  } else {
    const total = payload.total_lines ?? 0;
    let rangeLabel;
    if (payload.returned_lines > 0) {
      rangeLabel = `lines ${payload.start_line}-${payload.end_line} of ${total}`;
    } else if (total === 0) {
      rangeLabel = 'empty file; no lines returned';
    } else {
      rangeLabel = `no lines returned (file has ${total} lines)`;
    }
    lines.push(`**${payload.path}** — ${rangeLabel}`);
  }

  if (showMetadata) {
    lines.push('', `Encoding: ${payload.encoding ?? 'binary'}`, `SHA-256: ${payload.sha256}`);
  }

  if (!payload.is_binary && payload.start_line !== null && payload.start_line !== undefined) {
    const language = languageByExtension.get(path.extname(payload.path).toLowerCase()) ?? 'text';
    lines.push('', markdownCodeFence(payload.content ?? '', language));
  }

  for (const warning of payload.warnings ?? []) {
    lines.push('', `> Note: ${warning}`);
  }

  if (payload.next_start_line !== null && payload.next_start_line !== undefined) {
    lines.push('', `_Next: start_line=${payload.next_start_line}_`);
  }

  return lines.join('\n');
}

function renderSuccess(tool, payload) {
  switch (tool) {
    case 'fs_read':
      return renderReadResult(payload);
    case 'fs_write':
      return `${payload.created ? 'Created' : 'Updated'} ${payload.path} (${payload.bytes_written} bytes)`;
    case 'fs_replace':
      return `Replaced ${payload.replaced} occurrence${payload.replaced === 1 ? '' : 's'} in ${payload.path}`;
    case 'fs_apply_patch': {
      const heading = payload.check_only ? `Patch is valid for ${payload.root}` : `Patch applied to ${payload.root}`;
      return [heading, payload.stdout, payload.stderr].filter(Boolean).join('\n');
    }
    case 'fs_list': {
      const lines = [
        'Mode  Length LastWriteTime       Name',
        '----  ------ -------------       ----'
      ];
      if (payload.entries.length === 0) {
        lines.push('(empty directory)');
      } else {
        for (const entry of payload.entries) {
          const mode = entry.type === 'directory' ? 'd----'
            : entry.type === 'symlink' ? 'l----'
              : entry.type === 'file' ? '-a---'
                : '-----';
          const size = entry.type === 'file' ? String(entry.size) : '';
          lines.push(`${mode} ${size.padStart(6)} ${formatLocalTimestamp(entry.modified_at)} ${entry.path}`);
        }
      }
      if (payload.truncated) lines.push(`[truncated after ${payload.count} entries]`);
      return lines.join('\n');
    }
    case 'web_fetch': {
      const heading = payload.title ? `# ${payload.title}` : `URL: ${payload.final_url}`;
      const metadata = `Status: ${payload.status}\nFinal URL: ${payload.final_url}`;
      const links = payload.links.length > 0
        ? `\n\nLinks:\n${payload.links.map((link) => `- ${link.text}: ${link.href}`).join('\n')}`
        : '';
      return `${heading}\n\n${metadata}\n\n${payload.content}${links}`;
    }
    default:
      return typeof payload === 'string' ? payload : JSON.stringify(payload);
  }
}

function failure(error) {
  const normalized =
    error instanceof ToolError
      ? { code: error.code, message: error.message, details: error.details ?? null }
      : { code: 'INTERNAL_ERROR', message: error?.message || String(error), details: null };
  const details = normalized.details
    ? Object.entries(normalized.details)
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      .map(([key, value]) => `- ${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`)
      .join('\n')
    : '';
  const text = `## ERROR \`${normalized.code}\`\n\n${normalized.message}${details ? `\n\n${details}` : ''}`;
  return {
    isError: true,
    content: [{ type: 'text', text }]
  };
}

async function run(tool, handler) {
  try {
    return textResult(renderSuccess(tool, await handler()));
  } catch (error) {
    return failure(error);
  }
}

const rootSchema = z.string().min(1).describe('Absolute workspace root. All accessed paths must stay inside it.');
const pathSchema = z.string().min(1).describe('Path relative to root, or an absolute path inside root.');

server.registerTool(
  'fs_read',
  {
    title: 'Read text file',
    description:
      'Stream a text file from the workspace with encoding handling, line ranges, size limits, binary detection, and boundary notices. Returns Markdown with a fenced code block, current line range, total lines, and a next-range hint when more lines remain. Encoding and SHA-256 are shown on the first read and again only after the file changes. Calls return at most max_lines (default 200); use start_line/end_line to page through large files.',
    inputSchema: {
      root: rootSchema,
      path: pathSchema,
      start_line: z.number().int().positive().optional().describe('First 1-based line to return.'),
      end_line: z.number().int().positive().optional().describe('Last 1-based line to return.'),
      max_lines: z.number().int().positive().max(10_000).default(200).describe('Maximum number of lines to return per call.'),
      max_bytes: z.number().int().positive().max(2_000_000).default(1_000_000).describe('Maximum bytes of returned content.'),
      encoding: z.string().default('auto').describe("Text encoding, or 'auto' for BOM/UTF-8 detection.")
    },
    annotations: {
      title: 'Read text file',
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false
    }
  },
  (args) => run('fs_read', () => readTextFile(args))
);

server.registerTool(
  'fs_write',
  {
    title: 'Write text file',
    description:
      'Write a text file atomically with overwrite protection, parent directory creation, optional backup, and SHA-256 metadata. Use this instead of shell redirection or Set-Content.',
    inputSchema: {
      root: rootSchema,
      path: pathSchema,
      content: z.string().describe('Complete UTF-8-compatible text content to write.'),
      overwrite: z.boolean().default(false).describe('Allow replacing an existing file.'),
      create_parents: z.boolean().default(true).describe('Create missing parent directories.'),
      backup: z.boolean().default(false).describe('Copy an existing file to a timestamped .bak file before writing.'),
      encoding: z.string().default('utf-8').describe('Output encoding supported by iconv-lite.')
    },
    annotations: {
      title: 'Write text file',
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false
    }
  },
  (args) => run('fs_write', () => writeTextFile(args))
);

server.registerTool(
  'fs_replace',
  {
    title: 'Replace exact text',
    description:
      'Replace exact text in a file only when the expected occurrence count matches. The operation is validated before any write and uses atomic replacement. Auto encoding rejects files that are not valid UTF-8 so non-UTF-8 content is not silently corrupted.',
    inputSchema: {
      root: rootSchema,
      path: pathSchema,
      old_text: z.string().min(1).describe('Exact text to find.'),
      new_text: z.string().describe('Replacement text.'),
      expected_occurrences: z.union([z.number().int().positive(), z.literal('all')]).default(1).describe('Required exact count, or all.'),
      encoding: z.string().default('auto').describe("Text encoding, or 'auto' for BOM/UTF-8 detection.")
    },
    annotations: {
      title: 'Replace exact text',
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false
    }
  },
  (args) => run('fs_replace', () => replaceText(args))
);

server.registerTool(
  'fs_apply_patch',
  {
    title: 'Apply unified patch',
    description:
      'Validate and apply a unified diff to files inside the workspace using git apply. Validation happens before mutation. Use this for multi-line or multi-file code edits instead of shell string replacement.',
    inputSchema: {
      root: rootSchema,
      patch: z.string().min(1).describe('Unified diff with ---/+++ headers and @@ hunks.'),
      check_only: z.boolean().default(false).describe('Only validate the patch without changing files.')
    },
    annotations: {
      title: 'Apply unified patch',
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false
    }
  },
  (args) => run('fs_apply_patch', () => applyPatch(args))
);

server.registerTool(
  'fs_list',
  {
    title: 'List directory',
    description:
      'List files and directories as compact, space-aligned plain text with type, size, modification time, optional recursion, hidden-file control, exclusions, and result truncation. Use this instead of dir/ls when structured listing metadata is useful.',
    inputSchema: {
      root: rootSchema,
      path: z.string().default('.').describe('Directory path relative to root, or an absolute path inside root.'),
      recursive: z.boolean().default(false),
      max_depth: z.number().int().positive().max(20).default(3),
      include_hidden: z.boolean().default(false),
      max_entries: z.number().int().positive().max(10000).default(2000),
      exclude: z.array(z.string()).default(['.git', 'node_modules']).describe('Directory or file names to skip.')
    },
    annotations: {
      title: 'List directory',
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false
    }
  },
  (args) => run('fs_list', () => listDirectory(args))
);

server.registerTool(
  'web_fetch',
  {
    title: 'Fetch web page',
    description:
      'Fetch a public HTTP(S) page and return a readable plain-text result with a title, status, final URL, Markdown or text content, and optional links. HTTP and network failures return structured error details. Use this for known URLs before falling back to browser automation or shell-based HTTP clients.',
    inputSchema: {
      url: z.string().url().describe('Absolute HTTP or HTTPS URL.'),
      format: z.enum(['markdown', 'text']).default('markdown'),
      max_chars: z.number().int().min(1000).max(200000).default(40000),
      include_links: z.boolean().default(true),
      timeout_ms: z.number().int().min(1000).max(30000).default(30000)
    },
    annotations: {
      title: 'Fetch web page',
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: true
    }
  },
  (args) => run('web_fetch', () => fetchWebPage(args))
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('codex-dev-tools MCP server running on stdio');
}

main().catch((error) => {
  console.error('codex-dev-tools server error:', error);
  process.exit(1);
});
