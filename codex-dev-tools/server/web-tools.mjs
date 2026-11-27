import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import iconv from 'iconv-lite';
import { ToolError } from './fs-tools.mjs';
import { VERSION } from './package-info.mjs';

const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
export const MAX_FETCH_TIMEOUT_MS = 30_000;

function charsetFromContentType(contentType) {
  const match = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType || '');
  return match ? match[1].trim() : null;
}

function decodeBody(buffer, contentType) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return iconv.decode(buffer.subarray(3), 'utf8');
  }
  const charset = charsetFromContentType(contentType);
  if (charset && iconv.encodingExists(charset)) {
    return iconv.decode(buffer, charset);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return iconv.decode(buffer, 'utf8');
  }
}

async function readBodyLimited(response, maxBytes) {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new ToolError('RESPONSE_TOO_LARGE', `Response exceeds ${maxBytes} bytes`, { contentLength });
  }
  if (!response.body) {
    return Buffer.from(await response.arrayBuffer());
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ToolError('RESPONSE_TOO_LARGE', `Response exceeds ${maxBytes} bytes`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function selectMainContent($) {
  const candidates = [];
  $('article, main, [role="main"]').each((_, element) => {
    const textLength = $(element).text().replace(/\s+/g, ' ').trim().length;
    candidates.push({ element, textLength });
  });
  if (candidates.length > 0) {
    candidates.sort((a, b) => b.textLength - a.textLength);
    return $(candidates[0].element);
  }
  return $('body');
}

function cleanText(value) {
  return value.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function extractHtml(html, finalUrl, format, includeLinks) {
  const $ = cheerio.load(html);
  const title = ($('meta[property="og:title"]').attr('content') || $('title').first().text() || '').trim() || null;
  const description = ($('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content') || '').trim() || null;
  const canonical = $('link[rel="canonical"]').attr('href') || null;
  const lang = $('html').attr('lang') || null;

  const links = [];
  if (includeLinks) {
    const seen = new Set();
    $('a[href]').each((_, element) => {
      if (links.length >= 100) return;
      const text = $(element).text().replace(/\s+/g, ' ').trim();
      const rawHref = $(element).attr('href');
      if (!rawHref) return;
      try {
        const href = new URL(rawHref, finalUrl).toString();
        if (!/^https?:/i.test(href) || seen.has(href)) return;
        seen.add(href);
        links.push({ text: text || href, href });
      } catch {
        // Ignore malformed links.
      }
    });
  }

  const contentRoot = selectMainContent($).first();
  contentRoot.find('script, style, noscript, template, svg, canvas, iframe, form, button, input, select, textarea').remove();
  contentRoot.find('nav, header, footer, aside').remove();
  contentRoot.find('[aria-hidden="true"]').remove();

  let content;
  if (format === 'text') {
    content = cleanText(contentRoot.text());
  } else {
    const turndown = new TurndownService({
      headingStyle: 'atx',
      bulletListMarker: '-',
      codeBlockStyle: 'fenced',
      emDelimiter: '*'
    });
    turndown.remove(['script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'form', 'button']);
    content = cleanText(turndown.turndown(contentRoot.html() || ''));
  }

  return { title, description, canonical, lang, content, links };
}

export async function fetchWebPage({ url, format = 'markdown', max_chars = 40000, include_links = true, timeout_ms = MAX_FETCH_TIMEOUT_MS }) {
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new ToolError('INVALID_URL', 'url must be an absolute HTTP or HTTPS URL');
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new ToolError('INVALID_URL_SCHEME', 'Only http and https URLs are supported');
  }

  const effectiveTimeoutMs = Math.max(1000, Math.min(Number(timeout_ms) || MAX_FETCH_TIMEOUT_MS, MAX_FETCH_TIMEOUT_MS));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  try {
    let response;
    try {
      response = await fetch(parsedUrl, {
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'user-agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36 CodexDevTools/${VERSION}`,
          accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8',
          'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8'
        }
      });
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new ToolError('FETCH_TIMEOUT', `Request timed out after ${effectiveTimeoutMs} ms`, {
          url,
          timeout_ms: effectiveTimeoutMs
        });
      }
      throw new ToolError('FETCH_FAILED', `Failed to fetch URL: ${error.message}`, { url });
    }

    const finalUrl = response.url || parsedUrl.toString();
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const buffer = await readBodyLimited(response, DEFAULT_MAX_BYTES);
    const decoded = decodeBody(buffer, contentType);

    if (response.status >= 400) {
      const excerptSource = contentType.includes('text/html')
        ? cheerio.load(decoded)('body').text()
        : decoded;
      const bodyExcerpt = cleanText(excerptSource).slice(0, 2000);
      throw new ToolError('HTTP_STATUS_ERROR', `Request failed with HTTP ${response.status}`, {
        url,
        final_url: finalUrl,
        status: response.status,
        status_text: response.statusText || null,
        content_type: contentType || null,
        body_excerpt: bodyExcerpt || null
      });
    }

    const isHtml = contentType.includes('text/html') || /^\s*<!doctype html/i.test(decoded) || /^\s*<html[\s>]/i.test(decoded);

    let title = null;
    let description = null;
    let canonical = null;
    let lang = null;
    let links = [];
    let content;

    if (isHtml) {
      const extracted = extractHtml(decoded, finalUrl, format, include_links);
      ({ title, description, canonical, lang, links } = extracted);
      content = extracted.content;
    } else if (contentType.includes('application/json')) {
      try {
        content = JSON.stringify(JSON.parse(decoded), null, 2);
      } catch {
        content = decoded;
      }
    } else {
      content = decoded;
    }

    if (content.length > max_chars) {
      content = `${content.slice(0, max_chars)}\n\n[truncated]`;
    }

    return {
      url,
      final_url: finalUrl,
      status: response.status,
      content_type: contentType || null,
      title,
      description,
      canonical,
      lang,
      format,
      content,
      links,
      bytes: buffer.length,
      truncated: content.endsWith('\n\n[truncated]')
    };
  } catch (error) {
    if (error instanceof ToolError) throw error;
    if (error.name === 'AbortError') {
      throw new ToolError('FETCH_TIMEOUT', `Request timed out after ${effectiveTimeoutMs} ms`, {
        url,
        timeout_ms: effectiveTimeoutMs
      });
    }
    throw new ToolError('FETCH_FAILED', `Failed to fetch URL: ${error.message}`, { url });
  } finally {
    clearTimeout(timeout);
  }
}
