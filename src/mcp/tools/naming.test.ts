import { describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { NAME_RULE, PepitaHttpError, type PepitaApi } from '../../platform';
import { registerNamingTools, nameAndTag } from './naming';
import type { ToolResult } from './result';

interface Config {
  description?: string;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean };
}
type Handler = (args: never) => Promise<ToolResult>;

function register(client: PepitaApi) {
  const configs = new Map<string, Config>();
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool(name: string, config: Config, handler: Handler) {
      configs.set(name, config);
      handlers.set(name, handler);
    }
  } as unknown as McpServer;
  registerNamingTools(server, client);
  return { configs, handlers };
}

const text = (r: ToolResult) => r.content.map((c) => c.text).join(' ');

/** A client that records what it was asked and answers like the app routes. */
function fakeClient(fail?: PepitaHttpError) {
  const calls: unknown[][] = [];
  const answer = <T>(v: T) => (fail ? Promise.reject(fail) : Promise.resolve(v));
  const client = {
    createCollection: (slug: string, kind: string, name: string) => {
      calls.push(['createCollection', slug, kind, name]);
      return answer({ tag: kind === 'form' ? 'kontakt' : 'recepty', name });
    },
    renameSite: (slug: string, name: string) => {
      calls.push(['renameSite', slug, name]);
      return answer({ slug, name });
    },
    renameCollection: (slug: string, tag: string, name: string) => {
      calls.push(['renameCollection', slug, tag, name]);
      return answer({ tag, name });
    }
  } as unknown as PepitaApi;
  return { client, calls };
}

describe('naming tool registration', () => {
  const { configs } = register({} as PepitaApi);

  it('registers the three tools as safe writes with an annotation title', () => {
    for (const name of ['create_form', 'create_collection', 'set_name']) {
      const c = configs.get(name)!;
      expect(c, name).toBeDefined();
      expect(c.annotations?.title, name).toBeTruthy();
      expect(c.annotations?.readOnlyHint, name).toBe(false);
      expect(c.annotations?.destructiveHint, name).toBe(false);
    }
  });

  it('steers away from editing an existing tag', () => {
    expect(configs.get('create_form')!.description).toMatch(/set_name/);
    expect(configs.get('create_collection')!.description).toMatch(/write_content_template/);
    expect(configs.get('set_name')!.description).toMatch(/never edit an existing _form/i);
  });
});

describe('create_form', () => {
  it('creates a form collection and hands back the _form markup', async () => {
    const { client, calls } = fakeClient();
    const r = await register(client).handlers.get('create_form')!({ slug: 'acme', name: 'Kontakt' } as never);
    expect(calls).toEqual([['createCollection', 'acme', 'form', 'Kontakt']]);
    expect(r.isError).toBeUndefined();
    expect(text(r)).toContain('name="_form" value="kontakt"');
  });

  it('refuses a name that breaks the rule without calling the server', async () => {
    const { client, calls } = fakeClient();
    const r = await register(client).handlers.get('create_form')!({ slug: 'acme', name: 'a\nb' } as never);
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(NAME_RULE);
    expect(calls).toEqual([]);
  });

  it('answers a 403 without a code as an error naming the Owner or Admin', async () => {
    const { client } = fakeClient(new PepitaHttpError(403, 'forbidden'));
    const r = await register(client).handlers.get('create_form')!({ slug: 'acme', name: 'Kontakt' } as never);
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/Owner or Admin/);
    expect(text(r)).not.toMatch(/Co-owner/);
  });

  it("answers a role refusal as an error naming what the role doesn't allow", async () => {
    const { client } = fakeClient(new PepitaHttpError(403, 'no', 'permission_denied'));
    const r = await register(client).handlers.get('create_form')!({ slug: 'acme', name: 'Kontakt' } as never);
    expect(r.isError).toBe(true);
    expect(text(r)).toBe(
      "Your role on this website doesn't allow creating forms. The agency or a workspace Admin can do it."
    );
  });
});

describe('create_collection', () => {
  it('creates a content collection and names the next step with the tag', async () => {
    const { client, calls } = fakeClient();
    const r = await register(client).handlers.get('create_collection')!({ slug: 'acme', name: 'Recepty' } as never);
    expect(calls).toEqual([['createCollection', 'acme', 'content', 'Recepty']]);
    expect(text(r)).toContain('write_content_template with name "recepty"');
    expect(text(r)).toContain('<pepita-content mode="list" name="recepty">');
    expect(text(r)).toContain('/recepty/');
  });
});

describe('set_name', () => {
  it('renames the site when no tag is given', async () => {
    const { client, calls } = fakeClient();
    const r = await register(client).handlers.get('set_name')!({ slug: 'acme', name: 'مخبز' } as never);
    expect(calls).toEqual([['renameSite', 'acme', 'مخبز']]);
    expect(text(r)).toContain('"مخبز"');
    expect(text(r)).toContain('unchanged');
  });

  it('renames a form or collection by its tag', async () => {
    const { client, calls } = fakeClient();
    const r = await register(client).handlers.get('set_name')!({ slug: 'acme', tag: 'contact', name: 'Write to us' } as never);
    expect(calls).toEqual([['renameCollection', 'acme', 'contact', 'Write to us']]);
    expect(text(r)).toContain('contact is now called "Write to us"');
  });

  it('says which tag was not found on a 404', async () => {
    const { client } = fakeClient(new PepitaHttpError(404, 'not found'));
    const r = await register(client).handlers.get('set_name')!({ slug: 'acme', tag: 'nope', name: 'X' } as never);
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('"nope"');
  });

  it('answers a refused site rename as an error', async () => {
    const { client } = fakeClient(new PepitaHttpError(403, 'forbidden'));
    const r = await register(client).handlers.get('set_name')!({ slug: 'acme', name: 'Acme' } as never);
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/Owner or Admin/);
  });

  it('names the rename a role refuses', async () => {
    const { client } = fakeClient(new PepitaHttpError(403, 'no', 'permission_denied'));
    const h = register(client).handlers.get('set_name')!;
    const site = await h({ slug: 'acme', name: 'Acme' } as never);
    const tagged = await h({ slug: 'acme', tag: 'blog', name: 'Blog' } as never);
    expect(site.isError).toBe(true);
    expect(text(site)).toContain("doesn't allow renaming the website.");
    expect(text(tagged)).toContain("doesn't allow renaming forms and collections.");
  });

  it('passes any other server message through', async () => {
    const { client } = fakeClient(new PepitaHttpError(409, 'That tag is already used.', 'tag_taken'));
    const r = await register(client).handlers.get('set_name')!({ slug: 'acme', tag: 'blog', name: 'Blog' } as never);
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('That tag is already used.');
  });
});

describe('nameAndTag', () => {
  it('prints the tag alone when there is no name or it says nothing more', () => {
    expect(nameAndTag('contact')).toBe('contact');
    expect(nameAndTag('contact', 'contact')).toBe('contact');
  });

  it('prints the tag first and the name beside it', () => {
    expect(nameAndTag('contact', 'Write to us')).toBe('contact ("Write to us")');
  });
});
