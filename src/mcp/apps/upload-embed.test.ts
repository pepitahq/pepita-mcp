import { describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { UPLOAD_UI_MIME, UPLOAD_UI_URI, registerResources, uploadEmbedHtml, uploadEmbedMeta } from './upload-embed';

const CFG = { appOrigin: 'https://app.pepita.dev/some/path' };

type ReadResult = {
  contents: Array<{ uri: string; mimeType: string; text: string; _meta: ReturnType<typeof uploadEmbedMeta> }>;
};

function registered() {
  const out: Array<{
    name: string;
    uri: string;
    config: { mimeType?: string; _meta?: unknown };
    read: () => Promise<ReadResult>;
  }> = [];
  const server = {
    registerResource(name: string, uri: string, config: { mimeType?: string }, read: () => Promise<ReadResult>) {
      out.push({ name, uri, config, read });
    }
  } as unknown as McpServer;
  registerResources(server, CFG);
  return out;
}

describe('the upload embed resource', () => {
  it('registers ui://pepita/upload as an MCP App', async () => {
    const [r] = registered();
    expect(r.uri).toBe(UPLOAD_UI_URI);
    expect(r.config.mimeType).toBe('text/html;profile=mcp-app');
    const read = await r.read();
    expect(read.contents).toHaveLength(1);
    expect(read.contents[0]).toMatchObject({ uri: UPLOAD_UI_URI, mimeType: UPLOAD_UI_MIME });
    expect(read.contents[0].text).toBe(uploadEmbedHtml(CFG));
  });

  it('lets the embed connect to the app, by origin, and nothing else', async () => {
    const meta = uploadEmbedMeta(CFG);
    expect(meta.ui.csp.connectDomains).toEqual(['https://app.pepita.dev']);
    const [r] = registered();
    expect(r.config._meta).toEqual(meta);
    expect((await r.read()).contents[0]._meta).toEqual(meta);
  });
});

describe('the embed HTML', () => {
  const html = uploadEmbedHtml(CFG);

  it('is one self-contained document: no external script or stylesheet', () => {
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/<link[^>]+stylesheet/);
    expect(html).not.toContain('__APP_ORIGIN__');
    expect(html).not.toContain('__MAX_BYTES__');
  });

  it('speaks the MCP Apps handshake', () => {
    expect(html).toContain("'ui/initialize'");
    expect(html).toContain("'ui/notifications/initialized'");
    expect(html).toContain("'ui/notifications/tool-result'");
    expect(html).toContain('structuredContent');
    expect(html).toContain('apiBase');
  });

  it('only calls an apiBase on the app origin it was built with', () => {
    expect(html).toContain('var APP_ORIGIN = "https://app.pepita.dev";');
  });

  it('uploads as the shell route does: one octet-stream PUT per file, with the name and slot in the query', () => {
    expect(html).toContain("apiBase + '/files?name=' + encodeURIComponent(file.name)");
    expect(html).toContain("'&slot=' + slot");
    expect(html).toContain("x.open('PUT', url)");
    expect(html).toContain("x.setRequestHeader('Content-Type', 'application/octet-stream')");
    expect(html).toContain('x.upload.onprogress');
    expect(html).toContain('body.message');
    expect(html).toContain('r.file.url');
    // No presigned URL, no second call.
    expect(html).not.toContain('/complete');
    expect(html).not.toContain('uploadUrl');
    expect(html).not.toContain("method: 'POST'");
  });

  it('sends a videos request to the page instead of uploading it', () => {
    expect(html).toContain("sc.target === 'videos'");
    expect(html).toContain("'ui/open-link'");
  });

  it('follows the light and dark theme', () => {
    expect(html).toContain('prefers-color-scheme: dark');
    expect(html).toContain(':root[data-theme="dark"]');
    expect(html).toContain('ctx.theme');
  });

  // The page names no vendor. The platform's own vendors come from
  // HIDDEN_VENDORS (comma-separated, set in CI), so this file doesn't list them.
  it('names no vendor', () => {
    const lower = html.toLowerCase();
    const hidden = (process.env.HIDDEN_VENDORS ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
    for (const banned of ['cloudflare', 'claude', 'anthropic', ...hidden]) {
      expect(lower, banned).not.toMatch(new RegExp(`\\b${banned}\\b`));
    }
  });
});
