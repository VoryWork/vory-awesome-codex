import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import iconv from 'iconv-lite';

const MAX_READ_BYTES = 25 * 1024 * 1024;
const SAMPLE_BYTES = 8192;

export class ToolError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
    this.details = details;
  }
}

function isWithin(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function resolveRoot(root) {
  if (!root || !path.isAbsolute(root)) {
    throw new ToolError('INVALID_ROOT', 'root must be an absolute directory path');
  }
  let realRoot;
  try {
    realRoot = await fs.realpath(root);
  } catch (error) {
    throw new ToolError('ROOT_NOT_FOUND', `Workspace root does not exist: ${root}`, {
      cause: error.message
    });
  }
  const stat = await fs.stat(realRoot);
  if (!stat.isDirectory()) {
    throw new ToolError('ROOT_NOT_DIRECTORY', `Workspace root is not a directory: ${root}`);
  }
  return realRoot;
}

async function nearestExistingAncestor(target) {
  let cursor = target;
  while (true) {
    try {
      const real = await fs.realpath(cursor);
      return real;
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        throw new ToolError('PATH_RESOLUTION_FAILED', `Could not resolve path: ${target}`);
      }
      cursor = parent;
    }
  }
}

async function resolveSafePath(root, inputPath, { forWrite = false } = {}) {
  const realRoot = await resolveRoot(root);
  const requested = inputPath && inputPath.length > 0 ? inputPath : '.';
  const target = path.resolve(realRoot, requested);

  if (!isWithin(realRoot, target)) {
    throw new ToolError('PATH_OUTSIDE_ROOT', 'Path escapes the workspace root', {
      root: realRoot,
      requested,
      resolved: target
    });
  }

  if (!forWrite) {
    let realTarget;
    try {
      realTarget = await fs.realpath(target);
    } catch (error) {
      throw new ToolError('PATH_NOT_FOUND', `Path does not exist: ${requested}`, {
        resolved: target,
        cause: error.message
      });
    }
    if (!isWithin(realRoot, realTarget)) {
      throw new ToolError('SYMLINK_OUTSIDE_ROOT', 'Symlink target escapes the workspace root', {
        root: realRoot,
        target: realTarget
      });
    }
    return { root: realRoot, target: realTarget };
  }

  if (await exists(target)) {
    const realTarget = await fs.realpath(target);
    if (!isWithin(realRoot, realTarget)) {
      throw new ToolError('SYMLINK_OUTSIDE_ROOT', 'Symlink target escapes the workspace root', {
        root: realRoot,
        target: realTarget
      });
    }
  } else {
    const ancestor = await nearestExistingAncestor(path.dirname(target));
    if (!isWithin(realRoot, ancestor)) {
      throw new ToolError('PATH_OUTSIDE_ROOT', 'Path parent escapes the workspace root', {
        root: realRoot,
        ancestor
      });
    }
  }

  return { root: realRoot, target };
}

function decodeBuffer(buffer, requestedEncoding = 'auto') {
  if (requestedEncoding && requestedEncoding !== 'auto') {
    if (!iconv.encodingExists(requestedEncoding)) {
      throw new ToolError('UNSUPPORTED_ENCODING', `Unsupported encoding: ${requestedEncoding}`);
    }
    return { text: iconv.decode(buffer, requestedEncoding), encoding: requestedEncoding, lossy: false };
  }

  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { text: iconv.decode(buffer.subarray(3), 'utf8'), encoding: 'utf-8-bom', lossy: false };
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return { text: iconv.decode(buffer.subarray(2), 'utf16-le'), encoding: 'utf-16-le-bom', lossy: false };
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return { text: iconv.decode(buffer.subarray(2), 'utf16-be'), encoding: 'utf-16-be-bom', lossy: false };
  }

  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    return { text: decoder.decode(buffer), encoding: 'utf-8', lossy: false };
  } catch {
    return { text: iconv.decode(buffer, 'utf8'), encoding: 'utf-8-replacement', lossy: true };
  }
}

function detectReadEncoding(sample, requestedEncoding = 'auto') {
  if (requestedEncoding && requestedEncoding !== 'auto') {
    if (!iconv.encodingExists(requestedEncoding)) {
      throw new ToolError('UNSUPPORTED_ENCODING', `Unsupported encoding: ${requestedEncoding}`);
    }
    return {
      encoding: requestedEncoding,
      decoderEncoding: requestedEncoding,
      skipBytes: 0,
      lossy: false
    };
  }

  if (sample.length >= 3 && sample[0] === 0xef && sample[1] === 0xbb && sample[2] === 0xbf) {
    return { encoding: 'utf-8-bom', decoderEncoding: 'utf8', skipBytes: 3, lossy: false };
  }
  if (sample.length >= 2 && sample[0] === 0xff && sample[1] === 0xfe) {
    return { encoding: 'utf-16-le-bom', decoderEncoding: 'utf16-le', skipBytes: 2, lossy: false };
  }
  if (sample.length >= 2 && sample[0] === 0xfe && sample[1] === 0xff) {
    return { encoding: 'utf-16-be-bom', decoderEncoding: 'utf16-be', skipBytes: 2, lossy: false };
  }

  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    decoder.decode(sample, { stream: true });
    return { encoding: 'utf-8', decoderEncoding: 'utf8', skipBytes: 0, lossy: false };
  } catch {
    return { encoding: 'utf-8-replacement', decoderEncoding: 'utf8', skipBytes: 0, lossy: true };
  }
}

async function readPrefix(target, maxBytes = SAMPLE_BYTES) {
  const handle = await fs.open(target, 'r');
  try {
    const buffer = Buffer.alloc(maxBytes);
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function hashFile(target) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(target)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

function stripTrailingLineEnding(value) {
  if (value.endsWith('\r\n')) return value.slice(0, -2);
  if (value.endsWith('\n') || value.endsWith('\r')) return value.slice(0, -1);
  return value;
}

function looksBinary(buffer) {
  if (buffer.length === 0) return false;
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  if (sample.includes(0)) return true;
  let control = 0;
  for (const byte of sample) {
    if (byte < 7 || (byte > 13 && byte < 32)) control += 1;
  }
  return control / sample.length > 0.1;
}

async function atomicWrite(target, data) {
  const directory = path.dirname(target);
  await fs.mkdir(directory, { recursive: true });
  const temporary = path.join(
    directory,
    `.${path.basename(target)}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`
  );
  const displaced = path.join(
    directory,
    `.${path.basename(target)}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.old`
  );

  await fs.writeFile(temporary, data);
  let hadOriginal = false;
  try {
    if (await exists(target)) {
      await fs.rename(target, displaced);
      hadOriginal = true;
    }
    await fs.rename(temporary, target);
    if (hadOriginal) {
      await fs.rm(displaced, { force: true });
    }
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    if (hadOriginal && !(await exists(target))) {
      await fs.rename(displaced, target).catch(() => {});
    }
    throw error;
  }
}

export async function readTextFile({ root, path: requestedPath, start_line, end_line, max_lines = 200, max_bytes = 1_000_000, encoding = 'auto' }) {
  if (!Number.isInteger(max_lines) || max_lines < 1) {
    throw new ToolError('INVALID_MAX_LINES', 'max_lines must be a positive integer');
  }
  if (!Number.isInteger(max_bytes) || max_bytes < 1) {
    throw new ToolError('INVALID_MAX_BYTES', 'max_bytes must be a positive integer');
  }
  if (start_line != null && (!Number.isInteger(start_line) || start_line < 1)) {
    throw new ToolError('INVALID_START_LINE', 'start_line must be a positive integer');
  }
  if (end_line != null && (!Number.isInteger(end_line) || end_line < 1)) {
    throw new ToolError('INVALID_END_LINE', 'end_line must be a positive integer');
  }

  const { root: realRoot, target } = await resolveSafePath(root, requestedPath);
  const stat = await fs.stat(target);
  if (!stat.isFile()) {
    throw new ToolError('NOT_A_FILE', `Path is not a regular file: ${requestedPath}`);
  }
  if (stat.size > MAX_READ_BYTES) {
    throw new ToolError('FILE_TOO_LARGE', `File exceeds ${MAX_READ_BYTES} bytes`, { size: stat.size });
  }

  let sample;
  try {
    sample = await readPrefix(target);
  } catch (error) {
    throw new ToolError('READ_FAILED', 'Could not read file prefix', {
      path: target,
      cause: error.message
    });
  }

  const detected = detectReadEncoding(sample, encoding);
  const wideEncoding = /^utf-?16/i.test(detected.encoding) || /^utf-?16/i.test(encoding);
  if (!wideEncoding && looksBinary(sample)) {
    let fileSha;
    try {
      fileSha = await hashFile(target);
    } catch (error) {
      throw new ToolError('READ_FAILED', 'Could not hash binary file', {
        path: target,
        cause: error.message
      });
    }
    return {
      path: target,
      root: realRoot,
      encoding: null,
      size_bytes: stat.size,
      sha256: fileSha,
      is_binary: true,
      start_line: null,
      end_line: null,
      total_lines: null,
      returned_lines: 0,
      content: '',
      truncated: false,
      warnings: [],
      next_start_line: null
    };
  }
  const rangeRequested = start_line != null || end_line != null;
  const requestedStart = start_line ?? 1;
  const requestedEnd = end_line ?? Number.POSITIVE_INFINITY;
  const invalidRange = start_line != null && end_line != null && start_line > end_line;

  let currentLine = 1;
  let totalLines = 0;
  let currentLineHasContent = false;
  let currentLineRaw = '';
  let currentLineBytes = 0;
  let currentLineTooLarge = false;
  let selectedLines = 0;
  let firstSelectedLine = null;
  let lastSelectedLine = null;
  let selectedBytes = 0;
  let selectedRaw = '';
  let lineLimitHit = false;
  let byteLimitHit = false;
  let byteLimitLine = null;
  let lossy = detected.lossy;

  let currentLineSelected = !invalidRange
    && currentLine >= requestedStart
    && currentLine <= requestedEnd
    && selectedLines < max_lines;

  const resetCurrentLine = () => {
    const couldSelect = !invalidRange
      && currentLine >= requestedStart
      && currentLine <= requestedEnd;
    currentLineSelected = couldSelect && !byteLimitHit && selectedLines < max_lines;
    if (couldSelect && !byteLimitHit && selectedLines >= max_lines) {
      lineLimitHit = true;
    }
    currentLineRaw = '';
    currentLineBytes = 0;
    currentLineTooLarge = false;
  };

  const appendSegment = (segment) => {
    if (!currentLineSelected || currentLineTooLarge || segment.length === 0) return;
    const segmentBytes = Buffer.byteLength(segment, 'utf8');
    const remaining = max_bytes - selectedBytes;
    if (currentLineBytes + segmentBytes > remaining) {
      currentLineTooLarge = true;
      currentLineRaw = '';
      currentLineBytes = 0;
      if (!byteLimitHit) {
        byteLimitHit = true;
        byteLimitLine = currentLine;
      }
      return;
    }
    currentLineRaw += segment;
    currentLineBytes += segmentBytes;
  };

  const completeLine = () => {
    totalLines += 1;
    if (currentLineSelected && !currentLineTooLarge) {
      selectedRaw += currentLineRaw;
      selectedBytes += currentLineBytes;
      if (firstSelectedLine === null) firstSelectedLine = currentLine;
      lastSelectedLine = currentLine;
      selectedLines += 1;
    }
    currentLine += 1;
    currentLineHasContent = false;
    resetCurrentLine();
  };

  const processText = (text) => {
    let cursor = 0;
    while (cursor < text.length) {
      const newline = text.indexOf('\n', cursor);
      if (newline === -1) {
        const segment = text.slice(cursor);
        if (segment.length > 0) {
          currentLineHasContent = true;
          appendSegment(segment);
        }
        break;
      }

      const segment = text.slice(cursor, newline + 1);
      if (segment.length > 0) currentLineHasContent = true;
      appendSegment(segment);
      completeLine();
      cursor = newline + 1;
    }
  };

  const hash = crypto.createHash('sha256');
  const decoder = iconv.getDecoder(detected.decoderEncoding);
  let utf8Validator = detected.encoding === 'utf-8' || detected.encoding === 'utf-8-bom'
    ? new TextDecoder('utf-8', { fatal: true })
    : null;
  let skipBytes = detected.skipBytes;

  try {
    for await (const chunk of createReadStream(target)) {
      hash.update(chunk);
      let data = chunk;
      if (skipBytes > 0) {
        const dropped = Math.min(skipBytes, data.length);
        data = data.subarray(dropped);
        skipBytes -= dropped;
        if (data.length === 0) continue;
      }

      if (utf8Validator) {
        try {
          utf8Validator.decode(data, { stream: true });
        } catch {
          lossy = true;
          utf8Validator = null;
        }
      }

      const text = decoder.write(data);
      if (text) processText(text);
    }
    const tail = decoder.end();
    if (tail) processText(tail);
    if (currentLineHasContent) completeLine();
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError('READ_FAILED', 'Could not stream text file', {
      path: target,
      cause: error.message
    });
  }

  const fileSha = hash.digest('hex');
  const finalEncoding = lossy ? 'utf-8-replacement' : detected.encoding;
  const lineLimitReached = lineLimitHit && totalLines > (lastSelectedLine ?? 0);
  const warnings = [];

  if (lossy) {
    warnings.push('File contains invalid UTF-8 bytes; replacement characters may appear. Pass encoding explicitly before replacing text.');
  }
  if (invalidRange) {
    warnings.push(`start_line ${start_line} is greater than end_line ${end_line}; no lines returned.`);
  } else if (totalLines === 0) {
    if (rangeRequested) warnings.push('File is empty; no lines returned.');
  } else if (requestedStart > totalLines) {
    warnings.push(`start_line ${requestedStart} exceeds total_lines ${totalLines}; no lines returned.`);
  } else if (end_line != null && end_line > totalLines) {
    warnings.push(`end_line ${end_line} was clamped to total_lines ${totalLines}.`);
  }
  if (lineLimitReached) {
    warnings.push(`max_lines ${max_lines} reached; continue at start_line=${lastSelectedLine + 1}.`);
  }
  if (byteLimitHit) {
    warnings.push(`max_bytes ${max_bytes} reached at line ${byteLimitLine}; that line was not included.`);
  }

  let nextStartLine = null;
  if (!invalidRange && requestedStart <= totalLines) {
    if (byteLimitHit) {
      nextStartLine = byteLimitLine;
    } else if (lastSelectedLine !== null && lastSelectedLine < totalLines) {
      nextStartLine = lastSelectedLine + 1;
    }
  }

  let content = selectedRaw;
  if (rangeRequested) {
    content = stripTrailingLineEnding(content).replace(/\r\n?/g, '\n');
  } else if (lineLimitReached || byteLimitHit) {
    content = stripTrailingLineEnding(content);
  }

  return {
    path: target,
    root: realRoot,
    encoding: finalEncoding,
    size_bytes: stat.size,
    sha256: fileSha,
    is_binary: false,
    start_line: firstSelectedLine,
    end_line: lastSelectedLine,
    total_lines: totalLines,
    returned_lines: selectedLines,
    content,
    truncated: lineLimitReached || byteLimitHit,
    warnings,
    next_start_line: nextStartLine
  };
}

export async function writeTextFile({ root, path: requestedPath, content, overwrite = false, create_parents = true, backup = false, encoding = 'utf-8' }) {
  if (typeof content !== 'string') {
    throw new ToolError('INVALID_CONTENT', 'content must be a string');
  }
  if (!iconv.encodingExists(encoding)) {
    throw new ToolError('UNSUPPORTED_ENCODING', `Unsupported encoding: ${encoding}`);
  }

  const { root: realRoot, target } = await resolveSafePath(root, requestedPath, { forWrite: true });
  const parent = path.dirname(target);
  if (create_parents) {
    await fs.mkdir(parent, { recursive: true });
  } else if (!(await exists(parent))) {
    throw new ToolError('PARENT_NOT_FOUND', `Parent directory does not exist: ${parent}`);
  }

  const targetExists = await exists(target);
  if (targetExists && !overwrite) {
    throw new ToolError('FILE_EXISTS', 'File already exists and overwrite is false', { path: target });
  }
  const previousBuffer = targetExists ? await fs.readFile(target) : null;
  let backupPath = null;
  if (targetExists && backup) {
    backupPath = `${target}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
    await fs.copyFile(target, backupPath);
  }

  const encoded = iconv.encode(content, encoding);
  await atomicWrite(target, encoded);
  const encodedSha = sha256(encoded);

  return {
    path: target,
    root: realRoot,
    bytes_written: encoded.length,
    sha256: encodedSha,
    previous_sha256: previousBuffer ? sha256(previousBuffer) : null,
    created: !targetExists,
    overwritten: targetExists,
    backup_path: backupPath
  };
}

export async function replaceText({ root, path: requestedPath, old_text, new_text, expected_occurrences = 1, encoding = 'auto' }) {
  if (!old_text) {
    throw new ToolError('INVALID_OLD_TEXT', 'old_text must not be empty');
  }
  const { root: realRoot, target } = await resolveSafePath(root, requestedPath);
  const stat = await fs.stat(target);
  if (!stat.isFile()) {
    throw new ToolError('NOT_A_FILE', `Path is not a regular file: ${requestedPath}`);
  }
  if (stat.size > MAX_READ_BYTES) {
    throw new ToolError('FILE_TOO_LARGE', `File exceeds ${MAX_READ_BYTES} bytes`, { size: stat.size });
  }
  const originalBuffer = await fs.readFile(target);
  if (looksBinary(originalBuffer)) {
    throw new ToolError('BINARY_FILE', 'Cannot replace text in a binary file', { path: target });
  }
  const decoded = decodeBuffer(originalBuffer, encoding);
  if (encoding === 'auto' && decoded.lossy) {
    throw new ToolError(
      'ENCODING_REQUIRED',
      'File is not valid UTF-8; pass an explicit encoding before replacing text',
      { path: target }
    );
  }

  const occurrences = decoded.text.split(old_text).length - 1;
  if (expected_occurrences !== 'all' && occurrences !== expected_occurrences) {
    throw new ToolError('OCCURRENCE_MISMATCH', 'Text occurrence count did not match expectation', {
      path: target,
      expected: expected_occurrences,
      actual: occurrences
    });
  }
  if (occurrences === 0) {
    throw new ToolError('TEXT_NOT_FOUND', 'old_text was not found', { path: target });
  }

  const replacement = decoded.text.split(old_text).join(new_text);
  let writeEncoding = encoding;
  let outputText = replacement;
  if (encoding === 'auto') {
    if (decoded.encoding === 'utf-8-bom') {
      writeEncoding = 'utf-8';
      outputText = `\uFEFF${replacement}`;
    } else if (decoded.encoding === 'utf-16-le-bom') {
      writeEncoding = 'utf16-le';
      outputText = `\uFEFF${replacement}`;
    } else if (decoded.encoding === 'utf-16-be-bom') {
      writeEncoding = 'utf16-be';
      outputText = `\uFEFF${replacement}`;
    } else {
      writeEncoding = 'utf-8';
    }
  }
  const write = await writeTextFile({
    root,
    path: requestedPath,
    content: outputText,
    overwrite: true,
    create_parents: true,
    backup: false,
    encoding: writeEncoding
  });

  return {
    path: write.path,
    root: write.root,
    replaced: occurrences,
    occurrences_found: occurrences,
    bytes_written: write.bytes_written,
    sha256: write.sha256
  };
}

function runGitApply(root, patch, checkOnly) {
  return new Promise((resolve, reject) => {
    const args = ['-C', root, 'apply', '--whitespace=nowarn'];
    if (checkOnly) args.push('--check');
    args.push('-');
    const child = spawn('git', args, { cwd: root, windowsHide: true });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      reject(new ToolError('GIT_NOT_AVAILABLE', 'Unable to start git apply', { cause: error.message }));
    });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(patch, 'utf8');
  });
}

export async function applyPatch({ root, patch, check_only = false }) {
  if (!patch || !patch.trim()) {
    throw new ToolError('EMPTY_PATCH', 'patch must not be empty');
  }
  if (patch.includes('*** Begin Patch')) {
    throw new ToolError(
      'UNSUPPORTED_PATCH_FORMAT',
      'Use a unified diff with ---/+++ and @@ hunks, not the *** Begin Patch format'
    );
  }

  const realRoot = await resolveRoot(root);
  const check = await runGitApply(realRoot, patch, true);
  if (check.code !== 0) {
    throw new ToolError('PATCH_CHECK_FAILED', 'Patch failed validation; no files were changed', {
      stderr: check.stderr.trim(),
      stdout: check.stdout.trim()
    });
  }
  if (check_only) {
    return {
      root: realRoot,
      applied: false,
      check_only: true,
      stdout: check.stdout.trim(),
      stderr: check.stderr.trim()
    };
  }

  const applied = await runGitApply(realRoot, patch, false);
  if (applied.code !== 0) {
    throw new ToolError('PATCH_APPLY_FAILED', 'Patch validation succeeded but application failed', {
      stderr: applied.stderr.trim(),
      stdout: applied.stdout.trim()
    });
  }

  return {
    root: realRoot,
    applied: true,
    check_only: false,
    stdout: applied.stdout.trim(),
    stderr: applied.stderr.trim()
  };
}

export async function listDirectory({ root, path: requestedPath = '.', recursive = false, max_depth = 3, include_hidden = false, max_entries = 2000, exclude = ['.git', 'node_modules'] }) {
  const { root: realRoot, target } = await resolveSafePath(root, requestedPath);
  const startStat = await fs.stat(target);
  if (!startStat.isDirectory()) {
    throw new ToolError('NOT_A_DIRECTORY', `Path is not a directory: ${requestedPath}`);
  }

  const excluded = new Set(exclude);
  const entries = [];
  const queue = [{ absolute: target, relative: '.', depth: 0 }];
  let truncated = false;

  while (queue.length > 0) {
    const current = queue.shift();
    let dirents;
    try {
      dirents = await fs.readdir(current.absolute, { withFileTypes: true });
    } catch (error) {
      throw new ToolError('DIRECTORY_READ_FAILED', `Could not read directory: ${current.absolute}`, {
        cause: error.message
      });
    }
    dirents.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const dirent of dirents) {
      if (!include_hidden && dirent.name.startsWith('.')) continue;
      if (excluded.has(dirent.name)) continue;
      const absolute = path.join(current.absolute, dirent.name);
      const relative = current.relative === '.' ? dirent.name : path.posix.join(current.relative, dirent.name);
      let stat;
      try {
        stat = await fs.lstat(absolute);
      } catch {
        continue;
      }
      const type = dirent.isSymbolicLink() ? 'symlink' : dirent.isDirectory() ? 'directory' : dirent.isFile() ? 'file' : 'other';
      entries.push({
        path: relative,
        type,
        size: type === 'file' ? stat.size : null,
        modified_at: stat.mtime.toISOString()
      });
      if (entries.length >= max_entries) {
        truncated = true;
        break;
      }
      if (recursive && type === 'directory' && current.depth + 1 < max_depth) {
        queue.push({ absolute, relative, depth: current.depth + 1 });
      }
    }
    if (truncated) break;
  }

  return {
    root: realRoot,
    path: target,
    entries,
    count: entries.length,
    truncated
  };
}
