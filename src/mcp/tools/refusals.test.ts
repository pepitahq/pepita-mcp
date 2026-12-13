import { describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { PepitaHttpError, type PepitaApi } from '../../platform';
import { registerTools } from '../tools';
import { refusalText, type ToolResult } from './result';

/**
 * The app answers an action a person's role doesn't allow with
 * a 403 carrying `code: 'permission_denied'`, and every tool family turns that
 * into an error naming what the role doesn't allow. One case per family, against
 * a client that refuses every call the way the app does.
 */

const DENIED = { code: 'permission_denied', scope: 'site.files', level: 'write', message: 'Not allowed.' };

/** Every method rejects with the role refusal, `raw` answers it as a response and
 *  `undoHistory` returns it as a body, exactly as the real client does. */
function refusingClient(overrides: Partial<PepitaApi> = {}): PepitaApi {
  return new Proxy({} as PepitaApi, {
    get(_, prop) {
      const o = overrides as Record<string | symbol, unknown>;
      if (prop in o) return o[prop];
      if (prop === 'raw') return async () => Response.json(DENIED, { status: 403 });
      if (prop === 'undoHistory') return async () => DENIED;
      return async () => {
        throw new PepitaHttpError(403, DENIED.message, DENIED.code);
      };
    }
  });
}

type Handler = (args: Record<string, unknown>) => Promise<ToolResult>;

function handlers(client: PepitaApi): Map<string, Handler> {
  const out = new Map<string, Handler>();
  const server = {
    registerTool(name: string, _config: unknown, handler: Handler) {
      out.set(name, handler);
    }
  } as unknown as McpServer;
  registerTools(server, client);
  return out;
}

const text = (r: ToolResult) => r.content.map((c) => c.text).join('\n');

const EMAIL_META = {
  id: 't1', name: 'contact', sha: 'sha1', sizeBytes: 10, createdAt: 1,
  subject: 'Thanks!', from: 'info', fromName: 'acme', toField: 'email', replyTo: ''
};

/** [family, tool, args, extra client methods] */
const CASES: Array<[string, string, Record<string, unknown>, Partial<PepitaApi>?]> = [
  ['sites', 'create_site', { name: 'Acme' }],
  ['files', 'write_site_file', { slug: 'acme', path: 'about.html', content: '<p>x</p>' }],
  ['files', 'edit_site_file', { slug: 'acme', path: 'index.html', old_str: 'a', new_str: 'b' }],
  ['publishing', 'publish_site', { slug: 'acme' }],
  ['videos', 'rename_video', { slug: 'acme', id: 'v1', new_name: 'Intro' }],
  ['videos', 'delete_video', { slug: 'acme', id: 'v1' }],
  ['storage', 'delete_storage_file', { slug: 'acme', id: 'f1' }],
  ['email', 'write_email_template', { slug: 'acme', form_name: 'contact', html: '<p>x</p>' }],
  ['email', 'save_email_template', { slug: 'acme', form_name: 'contact' }, {
    listTemplates: async () => [EMAIL_META]
  }],
  ['content templates', 'write_content_template', { slug: 'acme', name: 'blog', html: '<article></article>' }],
  ['content records', 'add_content_records', { slug: 'acme', name: 'blog', records: [{ title: 'Hi' }] }],
  ['forms', 'list_form_records', { slug: 'acme', form_name: 'contact' }],
  ['naming', 'create_collection', { slug: 'acme', name: 'Blog' }],
  ['undo', 'undo_step', { slug: 'acme' }]
];

describe('a permission_denied answer, in every tool family', () => {
  for (const [family, tool, args, extra] of CASES) {
    it(`${family}: ${tool} answers with what the role doesn't allow`, async () => {
      const h = handlers(refusingClient(extra)).get(tool);
      expect(h, tool).toBeDefined();
      const r = await h!(args);
      expect(r.isError, tool).toBe(true);
      expect(text(r)).toBe(refusalText(tool));
    });
  }

  it('names the workspace for create_site and the website elsewhere', () => {
    expect(refusalText('create_site')).toBe(
      "Your role in this workspace doesn't allow creating websites. The agency or a workspace Admin can do it."
    );
    expect(refusalText('publish_site')).toBe(
      "Your role on this website doesn't allow publishing it. The agency or a workspace Admin can do it."
    );
  });

  it('names no vendor, plan or price (rule 11)', () => {
    for (const [, tool] of CASES) expect(refusalText(tool)).not.toMatch(/plan|price|\$|credit|upgrade/i);
  });
});

describe('the video tools keep the not-available gate for a bare 403', () => {
  // The availability gate answers a 403 with no code. Only that is still
  // "not available"; a role refusal is an error (above).
  const bare = refusingClient({ raw: async () => new Response('forbidden', { status: 403 }) });

  for (const [tool, args] of [
    ['get_video_original_url', { slug: 'acme', id: 'v1' }],
    ['rename_video', { slug: 'acme', id: 'v1', new_name: 'Intro' }],
    ['delete_video', { slug: 'acme', id: 'v1' }]
  ] as const) {
    it(`${tool}`, async () => {
      const r = await handlers(bare).get(tool)!({ ...args });
      expect(r.isError).toBeUndefined();
      expect(text(r)).toBe('Video assets are not available yet.');
    });
  }

  it('get_video_original_url answers a role refusal as an error', async () => {
    const r = await handlers(refusingClient()).get('get_video_original_url')!({ slug: 'acme', id: 'v1' });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe(refusalText('get_video_original_url'));
  });
});

describe('other failures keep their own text', () => {
  it('a 403 without the code is still the generic failure', async () => {
    const client = refusingClient({
      publish: async () => {
        throw new PepitaHttpError(403, 'Cross-site POST requests are forbidden');
      }
    });
    const r = await handlers(client).get('publish_site')!({ slug: 'acme' });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe('publish_site failed: Cross-site POST requests are forbidden');
  });
});
