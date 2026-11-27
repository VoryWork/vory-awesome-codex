import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import iconv from 'iconv-lite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  readTextFile,
  writeTextFile,
  replaceText,
  applyPatch,
  listDirectory
} from '../server/fs-tools.mjs';
import { fetchWebPage, MAX_FETCH_TIMEOUT_MS } from '../server/web-tools.mjs';

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-dev-tools-'));

try {
  const filePath = path.join(workspace, 'sample.txt');
  const initial = 'alpha\r\nbeta\r\ngamma\r\n';
  const written = await writeTextFile({
    root: workspace,
    path: 'sample.txt',
    content: initial,
    overwrite: true
  });
  assert.equal(written.created, true);
  assert.equal(written.bytes_written, Buffer.byteLength(initial));

  const fullRead = await readTextFile({ root: workspace, path: 'sample.txt' });
  assert.equal(fullRead.content, initial);
  assert.equal(fullRead.encoding, 'utf-8');
  assert.equal(fullRead.total_lines, 3);
  assert.equal(fullRead.returned_lines, 3);
  assert.match(fullRead.sha256, /^[a-f0-9]{64}$/);

  const read = await readTextFile({ root: workspace, path: 'sample.txt', start_line: 2, end_line: 3 });
  assert.equal(read.content, 'beta\ngamma');
  assert.equal(read.start_line, 2);
  assert.equal(read.end_line, 3);

  const outOfRange = await readTextFile({ root: workspace, path: 'sample.txt', start_line: 100 });
  assert.equal(outOfRange.returned_lines, 0);
  assert.equal(outOfRange.content, '');
  assert.equal(outOfRange.next_start_line, null);
  assert.ok(outOfRange.warnings.some((warning) => warning.includes('exceeds total_lines')));

  const invertedRange = await readTextFile({ root: workspace, path: 'sample.txt', start_line: 3, end_line: 1 });
  assert.equal(invertedRange.returned_lines, 0);
  assert.ok(invertedRange.warnings.some((warning) => warning.includes('greater than end_line')));

  const clampedRange = await readTextFile({ root: workspace, path: 'sample.txt', start_line: 2, end_line: 99 });
  assert.equal(clampedRange.end_line, 3);
  assert.ok(clampedRange.warnings.some((warning) => warning.includes('clamped')));

  const byteLimited = await readTextFile({ root: workspace, path: 'sample.txt', max_bytes: 4 });
  assert.equal(byteLimited.truncated, true);
  assert.equal(byteLimited.returned_lines, 0);
  assert.equal(byteLimited.next_start_line, 1);
  assert.ok(byteLimited.warnings.some((warning) => warning.includes('max_bytes')));

  const longContent = Array.from({ length: 250 }, (_, index) => `line${index + 1}`).join('\n');
  await writeTextFile({ root: workspace, path: 'long.txt', content: longContent });
  const firstPage = await readTextFile({ root: workspace, path: 'long.txt' });
  assert.equal(firstPage.start_line, 1);
  assert.equal(firstPage.end_line, 200);
  assert.equal(firstPage.total_lines, 250);
  assert.match(firstPage.content, /^line1\n/);
  assert.match(firstPage.content, /line200$/);
  assert.doesNotMatch(firstPage.content, /line201/);
  assert.equal(firstPage.next_start_line, 201);
  assert.ok(firstPage.warnings.some((warning) => warning.includes('max_lines')));
  const secondPage = await readTextFile({ root: workspace, path: 'long.txt', start_line: 201 });
  assert.equal(secondPage.start_line, 201);
  assert.equal(secondPage.end_line, 250);
  assert.equal(secondPage.next_start_line, null);

  const replaced = await replaceText({
    root: workspace,
    path: 'sample.txt',
    old_text: 'beta',
    new_text: 'beta2',
    expected_occurrences: 1
  });
  assert.equal(replaced.replaced, 1);
  assert.equal(await fs.readFile(filePath, 'utf8'), 'alpha\r\nbeta2\r\ngamma\r\n');

  const gbkPath = path.join(workspace, 'gbk.txt');
  const gbkOriginal = iconv.encode('你好 ABC', 'gbk');
  await fs.writeFile(gbkPath, gbkOriginal);
  await assert.rejects(
    replaceText({ root: workspace, path: 'gbk.txt', old_text: 'ABC', new_text: 'DEF' }),
    (error) => error.code === 'ENCODING_REQUIRED'
  );
  assert.deepEqual(await fs.readFile(gbkPath), gbkOriginal);
  const gbkRead = await readTextFile({ root: workspace, path: 'gbk.txt' });
  assert.equal(gbkRead.encoding, 'utf-8-replacement');
  assert.ok(gbkRead.warnings.some((warning) => warning.includes('invalid UTF-8')));
  const gbkReplaced = await replaceText({
    root: workspace,
    path: 'gbk.txt',
    old_text: 'ABC',
    new_text: 'DEF',
    encoding: 'gbk'
  });
  assert.equal(gbkReplaced.replaced, 1);
  assert.equal(iconv.decode(await fs.readFile(gbkPath), 'gbk'), '你好 DEF');

  const utf16Path = path.join(workspace, 'utf16.txt');
  await fs.writeFile(utf16Path, iconv.encode('\ufeff一\n二\n', 'utf16-le'));
  const utf16Read = await readTextFile({ root: workspace, path: 'utf16.txt' });
  assert.equal(utf16Read.encoding, 'utf-16-le-bom');
  assert.equal(utf16Read.total_lines, 2);
  assert.equal(utf16Read.content, '一\n二\n');

  const listing = await listDirectory({ root: workspace, recursive: true });
  assert.ok(listing.entries.some((entry) => entry.path === 'sample.txt'));

  execFileSync('git', ['init', '-q'], { cwd: workspace, windowsHide: true });
  const patch = [
    'diff --git a/sample.txt b/sample.txt',
    '--- a/sample.txt',
    '+++ b/sample.txt',
    '@@ -1,3 +1,3 @@',
    ' alpha',
    '-beta2',
    '+beta3',
    ' gamma',
    ''
  ].join('\n');
  const patchCheck = await applyPatch({ root: workspace, patch, check_only: true });
  assert.equal(patchCheck.applied, false);
  const patched = await applyPatch({ root: workspace, patch, check_only: false });
  assert.equal(patched.applied, true);
  assert.equal(await fs.readFile(filePath, 'utf8'), 'alpha\r\nbeta3\r\ngamma\r\n');

  const httpServer = http.createServer((request, response) => {
    if (request.url === '/missing') {
      response.statusCode = 404;
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end('<!doctype html><html><body><main>Not Found</main></body></html>');
      return;
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end('<!doctype html><html lang="en"><head><title>Local Test Page</title><meta name="description" content="smoke"></head><body><main><h1>Hello</h1><p>Structured web extraction works.</p><a href="/next">Next</a></main></body></html>');
  });
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const httpPort = httpServer.address().port;
  let web;
  try {
    web = await fetchWebPage({
      url: `http://127.0.0.1:${httpPort}/`,
      format: 'markdown',
      max_chars: 5000,
      include_links: true
    });
    assert.equal(web.status, 200);
    assert.equal(web.title, 'Local Test Page');
    assert.match(web.content, /Structured web extraction works/i);
    assert.ok(web.links.some((link) => link.href === `http://127.0.0.1:${httpPort}/next`));

    await assert.rejects(
      fetchWebPage({
        url: `http://127.0.0.1:${httpPort}/missing`,
        format: 'markdown',
        max_chars: 5000,
        include_links: true
      }),
      (error) => error.code === 'HTTP_STATUS_ERROR'
        && error.details?.status === 404
        && /Not Found/.test(error.details?.body_excerpt ?? '')
    );
  } finally {
    await new Promise((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
  }

  const slowServer = http.createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    response.write('headers and partial body received');
  });
  await new Promise((resolve) => slowServer.listen(0, '127.0.0.1', resolve));
  const slowPort = slowServer.address().port;
  try {
    const startedAt = Date.now();
    await assert.rejects(
      fetchWebPage({
        url: `http://127.0.0.1:${slowPort}/`,
        timeout_ms: 1000
      }),
      (error) => error.code === 'FETCH_TIMEOUT'
    );
    assert.ok(Date.now() - startedAt < 3000);
  } finally {
    slowServer.closeAllConnections?.();
    await new Promise((resolve) => slowServer.close(resolve));
  }
  assert.equal(MAX_FETCH_TIMEOUT_MS, 30_000);

  const packageJson = JSON.parse(await fs.readFile(path.join(pluginRoot, 'package.json'), 'utf8'));
  const packageLock = JSON.parse(await fs.readFile(path.join(pluginRoot, 'package-lock.json'), 'utf8'));
  const pluginJson = JSON.parse(await fs.readFile(path.join(pluginRoot, '.codex-plugin', 'plugin.json'), 'utf8'));
  const mcpConfig = JSON.parse(await fs.readFile(path.join(pluginRoot, '.mcp.json'), 'utf8'));
  const marketplaceConfig = JSON.parse(await fs.readFile(path.join(pluginRoot, '..', '.agents', 'plugins', 'marketplace.json'), 'utf8'));
  assert.equal(packageJson.version, '0.2.0');
  assert.equal(packageLock.version, packageJson.version);
  assert.equal(packageLock.packages[''].version, packageJson.version);
  assert.equal(pluginJson.version, packageJson.version);
  assert.equal(packageJson.license, 'MIT');
  assert.equal(packageLock.packages[''].license, 'MIT');
  assert.equal(
    mcpConfig.mcpServers.codex_dev_tools.default_tools_approval_mode,
    'prompt'
  );
  assert.equal(marketplaceConfig.name, 'vory-awesome-codex');
  assert.equal(marketplaceConfig.plugins[0].name, 'codex-dev-tools');
  assert.equal(marketplaceConfig.plugins[0].source.path, './codex-dev-tools');

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['server/index.mjs'],
    cwd: pluginRoot,
    stderr: 'pipe'
  });
  const client = new Client({ name: 'codex-dev-tools-smoke', version: '1.0.0' });
  await client.connect(transport);
  try {
    const tools = await client.listTools();
    const names = tools.tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, ['fs_apply_patch', 'fs_list', 'fs_read', 'fs_replace', 'fs_write', 'web_fetch']);
    const webFetchTool = tools.tools.find((tool) => tool.name === 'web_fetch');
    assert.equal(webFetchTool.inputSchema.properties.timeout_ms.maximum, 30_000);

    const toolRead = await client.callTool({
      name: 'fs_read',
      arguments: { root: workspace, path: 'sample.txt', start_line: 1, end_line: 1 }
    });
    assert.equal(toolRead.isError, undefined);
    assert.equal(toolRead.content[0].type, 'text');
    assert.match(toolRead.content[0].text, /lines 1-1 of 3/);
    assert.match(toolRead.content[0].text, /Encoding: utf-8/);
    assert.match(toolRead.content[0].text, /SHA-256: [a-f0-9]{64}/);
    assert.match(toolRead.content[0].text, /```text\nalpha\n```/);
    assert.match(toolRead.content[0].text, /_Next: start_line=2_/);
    assert.equal(toolRead.structuredContent, undefined);

    const repeatedRead = await client.callTool({
      name: 'fs_read',
      arguments: { root: workspace, path: 'sample.txt', start_line: 2, end_line: 2 }
    });
    assert.match(repeatedRead.content[0].text, /beta3/);
    assert.doesNotMatch(repeatedRead.content[0].text, /Encoding: utf-8/);
    assert.doesNotMatch(repeatedRead.content[0].text, /SHA-256:/);

    await fs.appendFile(filePath, '\ndelta\n');
    const changedRead = await client.callTool({
      name: 'fs_read',
      arguments: { root: workspace, path: 'sample.txt', start_line: 1, end_line: 1 }
    });
    assert.match(changedRead.content[0].text, /Encoding: utf-8/);
    assert.match(changedRead.content[0].text, /SHA-256: [a-f0-9]{64}/);

    const boundaryRead = await client.callTool({
      name: 'fs_read',
      arguments: { root: workspace, path: 'long.txt', start_line: 999 }
    });
    assert.match(boundaryRead.content[0].text, /no lines returned/);
    assert.match(boundaryRead.content[0].text, /> Note: start_line 999 exceeds total_lines 250/);

    const pagedRead = await client.callTool({
      name: 'fs_read',
      arguments: { root: workspace, path: 'long.txt' }
    });
    assert.match(pagedRead.content[0].text, /lines 1-200 of 250/);
    assert.match(pagedRead.content[0].text, /_Next: start_line=201_/);

    const toolList = await client.callTool({
      name: 'fs_list',
      arguments: { root: workspace }
    });
    assert.match(toolList.content[0].text, /^Mode {2}Length LastWriteTime {7}Name\n/);
    assert.match(toolList.content[0].text, /-a---\s+\d+ \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2} sample\.txt/);
    assert.doesNotMatch(toolList.content[0].text, /^\{/);

    const toolError = await client.callTool({
      name: 'fs_read',
      arguments: { root: workspace, path: 'missing.txt' }
    });
    assert.equal(toolError.isError, true);
    assert.match(toolError.content[0].text, /^## ERROR `PATH_NOT_FOUND`\n\n/);

    const replaceError = await client.callTool({
      name: 'fs_replace',
      arguments: {
        root: workspace,
        path: 'sample.txt',
        old_text: 'not-present',
        new_text: 'replacement'
      }
    });
    assert.equal(replaceError.isError, true);
    assert.match(replaceError.content[0].text, /^## ERROR `OCCURRENCE_MISMATCH`\n\n/);
    assert.match(replaceError.content[0].text, /expected: 1/);
    assert.match(replaceError.content[0].text, /actual: 0/);
    assert.match(replaceError.content[0].text, /path: .*sample\.txt/);

    const encodingError = await client.callTool({
      name: 'fs_replace',
      arguments: {
        root: workspace,
        path: 'gbk.txt',
        old_text: 'DEF',
        new_text: 'XYZ'
      }
    });
    assert.equal(encodingError.isError, true);
    assert.match(encodingError.content[0].text, /^## ERROR `ENCODING_REQUIRED`\n\n/);
  } finally {
    await client.close();
  }

  console.log(JSON.stringify({
    ok: true,
    workspace,
    tools: ['fs_read', 'fs_write', 'fs_replace', 'fs_apply_patch', 'fs_list', 'web_fetch'],
    web_title: web.title,
    patch_applied: true,
    version: packageJson.version,
    fetch_timeout_max_ms: MAX_FETCH_TIMEOUT_MS
  }, null, 2));
} finally {
  await fs.rm(workspace, { recursive: true, force: true });
}
