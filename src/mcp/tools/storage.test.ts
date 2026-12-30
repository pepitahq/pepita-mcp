import { describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { PepitaHttpError, type PepitaApi, type UploadRequestTicket } from '../../platform';
import { registerStorageTools, formatStorageListing } from './storage';
import type { ToolResult } from './result';

interface Config {
  description?: string;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean };
  _meta?: { ui?: { resourceUri?: string } };
}
type Handler = (args: Record<string, unknown>) => Promise<ToolResult>;

function register(client: PepitaApi) {
  const configs = new Map<string, Config>();
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool(name: string, config: Config, handler: Handler) {
      configs.set(name, config);
      handlers.set(name, handler);
    }
  } as unknown as McpServer;
  registerStorageTools(server, client);
  return { configs, handlers };
}

const text = (r: ToolResult) => r.content.map((c) => c.text).join('\n');

const ID = 'a'.repeat(32);
const ticket = (target: 'storage' | 'videos'): UploadRequestTicket => ({
  id: ID,
  url: `https://app.test/upload/${ID}`,
  expiresAt: 1_700_000_000_000,
  target,
  apiBase: `https://app.test/api/v1/upload-requests/${ID}`
});

function linkClient(target: 'storage' | 'videos') {
  const calls: unknown[] = [];
  const client = {
    createUploadRequest: async (slug: string, body: unknown) => {
      calls.push([slug, body]);
      return ticket(target);
    }
  } as unknown as PepitaApi;
  return { client, calls };
}

async function createLink(args: Record<string, unknown>, target: 'storage' | 'videos') {
  const { client, calls } = linkClient(target);
  const r = await register(client).handlers.get('create_upload_link')!({ slug: 'acme', ...args });
  return { r, calls };
}

describe('storage tool registration', () => {
  const { configs } = register({} as PepitaApi);

  it('registers the three tools with the annotations the Directory reads', () => {
    expect(configs.get('list_storage_files')?.annotations).toMatchObject({ readOnlyHint: true });
    expect(configs.get('create_upload_link')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false
    });
    expect(configs.get('delete_storage_file')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true
    });
    for (const [name, c] of configs) {
      expect(c.annotations?.title, name).toBeTruthy();
      expect(c.description, name).toMatch(new RegExp(`Docs: https://pepita\\.dev/developers/#${name}$`));
    }
  });

  it('links create_upload_link to the embed on the tool definition', () => {
    expect(configs.get('create_upload_link')?._meta?.ui?.resourceUri).toBe('ui://pepita/upload');
  });

  it('says a deleted file may be served from cache for up to an hour', () => {
    expect(configs.get('delete_storage_file')?.description).toMatch(/cache for up to an hour/);
  });
});

describe('create_upload_link', () => {
  it('sends the target, ask and slots, defaulting to storage', async () => {
    const { calls } = await createLink(
      { ask: 'The price list', slots: [{ label: 'Price list', accept: ['pdf'] }] },
      'storage'
    );
    expect(calls).toEqual([
      ['acme', { target: 'storage', ask: 'The price list', slots: [{ label: 'Price list', accept: ['pdf'] }] }]
    ]);
  });

  it('puts the link for the person first, and returns the embed data', async () => {
    const { r } = await createLink({}, 'storage');
    const t = text(r);
    expect(t.split('\n')[0]).toContain(`https://app.test/upload/${ID}`);
    expect(t.split('\n')[0]).toMatch(/Give this link to the person you are working with/);
    expect(t).toMatch(/works for an hour, also on a phone/);
    expect(r.structuredContent).toEqual({
      requestId: ID,
      url: `https://app.test/upload/${ID}`,
      apiBase: `https://app.test/api/v1/upload-requests/${ID}`,
      target: 'storage',
      expiresAt: 1_700_000_000_000
    });
    expect(r._meta).toEqual({ ui: { resourceUri: 'ui://pepita/upload' } });
  });

  it('gives a Storage request the one shell command, after the link', async () => {
    const { r } = await createLink({}, 'storage');
    const t = text(r);
    const base = `https://app.test/api/v1/upload-requests/${ID}`;
    expect(t.indexOf('If you can run commands')).toBeGreaterThan(t.indexOf('/upload/'));
    expect(t).toContain(
      `curl -sS -X PUT --data-binary @FILE -H 'Content-Type: application/octet-stream' "${base}/files?name=FILE_NAME"`
    );
    expect(t).toMatch(/URL-encoded/);
    expect(t).toMatch(/file\.url is the file's public address/);
    // Said in words, not only shown in the command.
    expect(t).toMatch(/Content-Type: application\/octet-stream, as shown/);
    expect(t).toContain('One file is at most 95 MB.');
    // One request: no presigned URL, no second call.
    expect(t).not.toContain('POST');
    expect(t).not.toContain('complete');
    expect(t).not.toContain('uploadUrl');
    // No slots on this request: the command has none, and the text says why.
    expect(t).not.toContain('slot=');
    expect(t).toMatch(/only for links made with slots/);
  });

  it('adds the 0-based slot to the command when the request has slots', async () => {
    const { r } = await createLink({ slots: [{ label: 'Logo' }] }, 'storage');
    const t = text(r);
    expect(t).toContain('/files?name=FILE_NAME&slot=0"');
    expect(t).toMatch(/0-based/);
  });

  it('tells the model to warn about the per-minute charge for videos, with no price and no commands', async () => {
    const { r } = await createLink({ to: 'videos' }, 'videos');
    const t = text(r);
    expect(t).toContain(`https://app.test/upload/${ID}`);
    expect(t).toMatch(/BEFORE they upload/);
    expect(t).toMatch(/charged per minute/);
    expect(t).not.toMatch(/\$|USD|cent|€/i);
    expect(t).not.toMatch(/\d+(\.\d+)?\s*(per|\/)\s*min/i);
    expect(t).not.toContain('curl');
    expect(r.structuredContent?.target).toBe('videos');
    expect(r._meta).toEqual({ ui: { resourceUri: 'ui://pepita/upload' } });
  });

  it("reports the app's refusal in its own words", async () => {
    const client = {
      createUploadRequest: async () => {
        throw new PepitaHttpError(403, 'Uploads are paused on this site.');
      }
    } as unknown as PepitaApi;
    const r = await register(client).handlers.get('create_upload_link')!({ slug: 'acme' });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('Uploads are paused on this site.');
  });
});

describe('list_storage_files', () => {
  const listing = {
    files: [
      {
        id: 'f1',
        name: 'pricelist.pdf',
        size: 31 * 1024 * 1024,
        contentType: 'application/pdf',
        url: 'https://cdn.pepita.dev/aaa/bbb/ccc/f1/pricelist.pdf',
        createdAt: 1_700_000_000,
        uploadedBy: 'Alex'
      }
    ],
    usage: { usedBytes: 312 * 1024 * 1024, limitBytes: 1024 ** 3 }
  };

  it('lists id, name, size, type and address, then the usage line', () => {
    const out = formatStorageListing(listing);
    expect(out).toContain('f1  pricelist.pdf  31 MB  application/pdf');
    expect(out).toContain('  address: https://cdn.pepita.dev/aaa/bbb/ccc/f1/pricelist.pdf');
    expect(out).toContain('Storage: 312 MB of 1 GB used.');
  });

  it('says so when there is no limit, and when there are no files', () => {
    const out = formatStorageListing({ files: [], usage: { usedBytes: 0, limitBytes: null } });
    expect(out).toContain('No files in Storage yet.');
    expect(out).toContain('Storage: 0 B used (no limit).');
  });

  it('reads through the client', async () => {
    const client = { listStorageFiles: async () => listing } as unknown as PepitaApi;
    const r = await register(client).handlers.get('list_storage_files')!({ slug: 'acme' });
    expect(text(r)).toContain('pricelist.pdf');
  });
});

describe('delete_storage_file', () => {
  it('deletes by id and says the cache may serve it for up to an hour', async () => {
    const calls: unknown[] = [];
    const client = {
      deleteStorageFile: async (slug: string, id: string) => {
        calls.push([slug, id]);
      }
    } as unknown as PepitaApi;
    const r = await register(client).handlers.get('delete_storage_file')!({ slug: 'acme', id: 'f1' });
    expect(calls).toEqual([['acme', 'f1']]);
    expect(r.isError).toBeUndefined();
    expect(text(r)).toMatch(/up to an hour/);
  });
});
