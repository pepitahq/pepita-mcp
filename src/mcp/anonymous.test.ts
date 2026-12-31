import { describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { PepitaHttpError, type AnonymousSeen, type PepitaApi } from '../platform';
import { registerTools, type ToolResult } from './tools';
import { ANONYMOUS_TOOLS, AUTH_REQUIRED_META, authRequiredTool, missingSiteKey, type AnonymousCaller } from './anonymous';

type Handler = (args: Record<string, unknown>, extra?: unknown) => Promise<ToolResult>;
type Config = { inputSchema?: Record<string, unknown>; _meta?: { securitySchemes?: Array<{ type: string }> } };

function registered(client: PepitaApi, caller?: AnonymousCaller) {
  const tools = new Map<string, { config: Config; handler: Handler }>();
  const server = {
    registerTool(name: string, config: Config, handler: Handler) {
      tools.set(name, { config, handler });
    }
  } as unknown as McpServer;
  registerTools(server, client, caller);
  return tools;
}

/** Every method answers with `impl`, or throws by default. */
function anyClient(impl: (method: string) => unknown = (m) => { throw new Error(`no ${m}`); }): PepitaApi {
  return new Proxy({} as PepitaApi, { get: (_, prop) => () => impl(String(prop)) });
}

const KEY = 'k'.repeat(43);
const ORIGIN = 'https://app.test';

/** A caller whose client is `client`, and whose answers saw `seen`. */
function caller(client: PepitaApi, seen: AnonymousSeen = {}): AnonymousCaller & { keys: Array<string | undefined> } {
  const keys: Array<string | undefined> = [];
  return {
    appOrigin: ORIGIN,
    keys,
    clientFor(key) {
      keys.push(key);
      return { client, seen };
    }
  };
}

const text = (r: ToolResult) => r.content.map((c) => c.text).join('\n');
const FOOTER = /temporary draft until the person claims it[\s\S]*https:\/\/app\.test\/claim\/k{43}/;

describe('who can call each tool', () => {
  const tools = registered(anyClient());

  it('every tool declares its security schemes', () => {
    for (const [name, { config }] of tools) {
      const types = config._meta?.securitySchemes?.map((s) => s.type);
      expect(types, name).toEqual(ANONYMOUS_TOOLS.has(name) ? ['noauth', 'oauth2'] : ['oauth2']);
    }
  });

  it('names only tools that exist', () => {
    for (const name of ANONYMOUS_TOOLS) expect(tools.has(name), name).toBe(true);
  });

  it('gives site_key to the anonymous tools about a site, and only to them', () => {
    for (const [name, { config }] of tools) {
      const keyed = ANONYMOUS_TOOLS.has(name) && name !== 'create_site' && name !== 'get_building_guide';
      expect('site_key' in (config.inputSchema ?? {}), name).toBe(keyed || name === 'claim_site');
    }
  });

  it('never lets publishing, forms, email, video, Storage or images in before sign-in', () => {
    for (const name of [
      'publish_site', 'delete_preview', 'create_form', 'list_form_records', 'write_email_template',
      'list_videos', 'create_upload_link', 'add_content_image', 'get_content_image_upload_url',
      'list_sites', 'claim_site'
    ]) {
      expect(ANONYMOUS_TOOLS.has(name), name).toBe(false);
    }
  });

  it('declares the same list either way, so signing in changes nothing in it', () => {
    const anon = registered(anyClient(), caller(anyClient()));
    expect([...anon.keys()]).toEqual([...tools.keys()]);
    for (const [name, { config }] of anon) expect(Object.keys(config.inputSchema ?? {}), name).toEqual(Object.keys(tools.get(name)!.config.inputSchema ?? {}));
  });
});

describe('before sign-in', () => {
  it('a tool that needs an account asks for sign-in', async () => {
    const tools = registered(anyClient(), caller(anyClient()));
    for (const name of ['publish_site', 'list_sites', 'claim_site', 'create_form']) {
      const r = await tools.get(name)!.handler({ slug: 'acme-1234', site_key: KEY });
      expect(authRequiredTool(r), name).toBe(name);
    }
  });

  it('every anonymous tool about a site ends with the claim line, even when it fails', async () => {
    const c = caller(anyClient(), { expiresAt: Date.UTC(2027, 0, 6) / 1000 });
    const tools = registered(anyClient(), c);
    for (const name of ANONYMOUS_TOOLS) {
      if (name === 'create_site' || name === 'get_building_guide') continue;
      const r = await tools.get(name)!.handler({ slug: 'acme-1234', site_key: KEY, path: 'index.html', content: 'x', name: 'x', topic: 'forms' });
      expect(text(r), name).toMatch(FOOTER);
      expect(text(r), name).toContain('deleted on 2027-01-06');
    }
    expect(new Set(c.keys)).toEqual(new Set([KEY]));
  });

  it('a successful call ends with it too', async () => {
    const client = anyClient((m) => {
      if (m === 'createPreview') return Promise.resolve({ name: 'draft', url: 'https://acme-1234--draft.pepita.page', sha: 'a' });
      throw new Error(m);
    });
    const r = await registered(client, caller(client)).get('create_preview')!.handler({ slug: 'acme-1234', site_key: KEY });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toContain('https://acme-1234--draft.pepita.page');
    expect(text(r)).toMatch(FOOTER);
    expect(text(r)).toContain('seven days after it was made');
  });

  it('asks for sign-in when the key is missing, on every tool about a site', async () => {
    const tools = registered(anyClient(), caller(anyClient()));
    for (const name of ANONYMOUS_TOOLS) {
      if (name === 'create_site' || name === 'get_building_guide') continue;
      for (const site_key of [undefined, ' ']) {
        const r = await tools.get(name)!.handler({ slug: 'acme-1234', site_key });
        expect(authRequiredTool(r), name).toBe(name);
        expect(missingSiteKey(r), name).toBe(true);
      }
    }
    expect(missingSiteKey(await tools.get('publish_site')!.handler({ slug: 'acme-1234' }))).toBe(false);
  });

  it('says only the app’s words for a claimed or expired site', async () => {
    for (const code of ['claimed', 'expired']) {
      const client = anyClient(() => {
        throw new PepitaHttpError(410, `the ${code} message`, code);
      });
      const r = await registered(client, caller(client, { code })).get('get_site_status')!.handler({ slug: 'acme-1234', site_key: KEY });
      expect(text(r)).toContain(`the ${code} message`);
      expect(text(r)).not.toMatch(FOOTER);
    }
  });

  it('asks for sign-in while the app’s switch is off', async () => {
    const client = anyClient(() => {
      throw new PepitaHttpError(404, 'off', 'anonymous_disabled');
    });
    const r = await registered(client, caller(client, { code: 'anonymous_disabled' })).get('list_site_files')!.handler({ slug: 'acme-1234', site_key: KEY });
    expect(r._meta?.[AUTH_REQUIRED_META]).toBe('list_site_files');
  });

  it('the guide needs no key and gets no claim line', async () => {
    const client = anyClient((m) => (m === 'buildingGuide' ? Promise.resolve('the guide') : Promise.reject(new Error(m))));
    const c = caller(client);
    const r = await registered(client, c).get('get_building_guide')!.handler({ topic: 'forms' });
    expect(text(r)).toBe('the guide');
    expect(c.keys).toEqual([undefined]);
  });
});

describe('create_site before sign-in', () => {
  it('answers with the slug, the key, the claim link and the day it goes', async () => {
    const calls: string[] = [];
    const client = anyClient((m) => {
      calls.push(m);
      return Promise.resolve({ slug: 'acme-1234', name: 'Acme', siteKey: KEY, claimUrl: `${ORIGIN}/claim/${KEY}`, expiresAt: Date.UTC(2027, 0, 6) / 1000 });
    });
    const r = await registered(client, caller(client)).get('create_site')!.handler({ name: 'Acme', workspace: 'ignored' });
    expect(calls).toEqual(['createAnonymousSite']);
    expect(text(r)).toContain('slug acme-1234');
    expect(text(r)).toContain(`site_key ${KEY}`);
    expect(text(r)).toMatch(/never write it out in a reply/);
    expect(text(r)).toMatch(FOOTER);
    expect(text(r)).toContain('deleted on 2027-01-06');
  });

  it('asks for sign-in while the switch is off', async () => {
    const client = anyClient(() => Promise.reject(new PepitaHttpError(404, 'off', 'anonymous_disabled')));
    const r = await registered(client, caller(client, { code: 'anonymous_disabled' })).get('create_site')!.handler({ name: 'Acme' });
    expect(authRequiredTool(r)).toBe('create_site');
  });

  it('passes a limit on, and says signing in is the way past it', async () => {
    const client = anyClient(() => Promise.reject(new PepitaHttpError(429, 'Three sites a day from one address.', 'anonymous_ip')));
    const r = await registered(client, caller(client, { code: 'anonymous_ip' })).get('create_site')!.handler({ name: 'Acme' });
    expect(text(r)).toContain('Three sites a day from one address.');
    expect(text(r)).toMatch(/signs in/);
  });
});

describe('signed in, with a site_key', () => {
  it('points to claim_site when the call fails', async () => {
    const client = anyClient(() => {
      throw new PepitaHttpError(404, 'not found');
    });
    const r = await registered(client).get('get_site_status')!.handler({ slug: 'acme-1234', site_key: KEY });
    expect(text(r)).toMatch(/call claim_site with its site_key/);
  });

  it('adds nothing when the call works or names no key', async () => {
    const client = anyClient(() => {
      throw new PepitaHttpError(404, 'not found');
    });
    const r = await registered(client).get('get_site_status')!.handler({ slug: 'acme-1234' });
    expect(text(r)).not.toMatch(/claim_site/);
  });
});
