import { describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PepitaApi } from '../platform';
import { PepitaHttpError } from '../platform';
import { registerTools } from './tools';
import type { ToolResult } from './tools';

// A tool DESCRIPTION is read by the model on every single call — it is the most
// model-facing text in the package, and nothing else pins it. Collect them by
// registering against a server that only records.
function descriptions(): Map<string, string> {
  const out = new Map<string, string>();
  const server = {
    registerTool(name: string, config: { description?: string }) {
      out.set(name, config.description ?? '');
    }
  } as unknown as McpServer;
  registerTools(server, {} as PepitaApi);
  return out;
}

describe('tool descriptions', () => {
  const descs = descriptions();

  it('registers both form-record tools', () => {
    expect(descs.has('get_form_records_count')).toBe(true);
    expect(descs.has('list_form_records')).toBe(true);
  });

  // "branch" is storage vocabulary. The sources are the live site, the editor
  // preview and a preview link — the names the founder's own tools use.
  it('never names a source "branch", in any tool', () => {
    for (const [name, d] of descs) expect(d, name).not.toMatch(/\bbranch\b/i);
  });

  // Counts are cross-source, reads are not. A model told only "how many it
  // holds" reads an empty editor source and reports the data missing.
  it('says the count tool sums every source and the read tool does not', () => {
    const d = descs.get('get_form_records_count')!;
    expect(d).toMatch(/every source combined/i);
    expect(d).toMatch(/list_form_records/);
    expect(d).toMatch(/editor preview/i);
  });

  it('says which source list_form_records reads by default', () => {
    expect(descs.get('list_form_records')!).toMatch(/editor preview/i);
  });

  // A tool result lands in the model's context; a spreadsheet's bytes don't
  // belong there. The description has to steer the model toward handing over
  // the link (and away from treating this as its way to READ submissions).
  it('registers get_form_export_url and steers the model toward the link, not the bytes', () => {
    const d = descs.get('get_form_export_url');
    expect(d).toBeDefined();
    expect(d).toMatch(/link/i);
    expect(d).toMatch(/list_form_records/);
  });
});

// The Directory validator reads `annotations.title`, NOT the top-level
// `title` (see the NOTE at the top of tools.ts), and a submission that sets
// only the top-level one is rejected. Capture the full config (not just `description`, which is all
// `descriptions()` above keeps) so this can check the field the portal
// actually reads.
/** The three annotation fields the Connectors Directory actually reads. All
 *  three are typed, so a tool wrongly advertising itself as destructive can't
 *  slip past — the type has to be able to express the field. */
interface RegisteredConfig {
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean };
}

function registeredConfigs(): Map<string, RegisteredConfig> {
  const out = new Map<string, RegisteredConfig>();
  const server = {
    registerTool(name: string, config: RegisteredConfig) {
      out.set(name, config);
    }
  } as unknown as McpServer;
  registerTools(server, {} as PepitaApi);
  return out;
}

describe('email template image tools', () => {
  const configs = registeredConfigs();

  it('both image tools carry annotations.title — its absence is invisible until a Directory submission is rejected', () => {
    for (const name of ['list_email_template_images', 'delete_email_template_image']) {
      expect(configs.get(name), name).toBeDefined();
      expect(configs.get(name)!.annotations?.title, name).toBeTruthy();
    }
  });

  /**
   * No way to put an image into an EMAIL TEMPLATE — not by upload and not by URL.
   *
   * ⛔ ONLY AN EMAIL TEMPLATE, not "anywhere in the surface", and that is the
   * interesting part: the general claim behind it — a model cannot hand over
   * bytes, and fetch-by-URL is an SSRF surface for no benefit — is TWO claims,
   * and only the first holds everywhere.
   *
   * It still holds here because an email body may reference ANY address: a model
   * that wants a picture in an email writes an external <img src> and is done. So
   * an upload tool would buy nothing and cost a fetch we would have to defend.
   *
   * It does NOT hold for a content record, because an {{image:}} field accepts
   * ONLY a pepita address — so with no way in, the field is simply unreachable
   * from this surface, which is a feature that exists and cannot be used. That is
   * why `add_content_image` and `get_content_image_upload_url` exist and are
   * excluded below by NAME rather than by weakening the pattern.
   */
  it('registers no way to put an image into an email template', () => {
    const names = [...configs.keys()].filter((n) => !n.includes('content'));
    expect(names.some((n) => /upload.*image|image.*upload|add.*image/i.test(n))).toBe(false);
  });
});

describe('the seven renames', () => {
  const names = new Set(descriptions().keys());

  // ⚠ THESE ARE THE OLD SPELLINGS ON PURPOSE — the whole point of the array is
  // that they must NOT be registered. A blanket rename sweep over this file will
  // silently invert the assertion into "the new names are absent", which passes
  // nothing and proves nothing.
  const RETIRED = [
    'get_status',
    'publish',
    'list_video_assets',
    'get_video_asset_original_url',
    'rename_asset',
    'delete_video_asset',
    'get_form_records'
  ];
  const REPLACEMENTS = [
    'get_site_status',
    'publish_site',
    'list_videos',
    'get_video_original_url',
    'rename_video',
    'delete_video',
    'list_form_records'
  ];

  it('registers every new name', () => {
    for (const n of REPLACEMENTS) expect(names.has(n), `${n} is not registered`).toBe(true);
  });

  // NO ALIASES was a deliberate call. This is what stops one being re-added
  // quietly: a duplicate tool would pass every other test in this file.
  it('registers NONE of the retired names', () => {
    for (const n of RETIRED) expect(names.has(n), `${n} is still registered`).toBe(false);
  });

  // `publish` is EXCLUDED from this scan, and that is not laziness. It is an
  // ordinary English verb the surface legitimately uses — "then publish", "do not
  // publish it in the site", "content has no publish step" — so scanning for it
  // would fail on descriptions that are perfectly correct. The other six are
  // snake_case and cannot appear in prose by accident, so the scan is exact for
  // them. `publish`'s real tool references are handled by hand.
  const SCANNABLE = RETIRED.filter((n) => n !== 'publish');

  it('leaves no description pointing at a retired name', () => {
    for (const [tool, desc] of descriptions()) {
      for (const n of SCANNABLE) {
        // The retired `get_form_records` is a PREFIX of the surviving
        // `get_form_records_count`, so a naive substring scan would flag that tool
        // forever. `\b` alone handles it: `_` is a word character, so there is no
        // boundary between the prefix and the rest. No lookahead needed.
        expect(desc, `${tool} still names ${n}`).not.toMatch(new RegExp(`\\b${n}\\b`));
      }
    }
  });
});

/**
 * Codex drops the tools that don't fit in 64,000 bytes, without an error, and that
 * space is shared with its own tools. Say what a model gets wrong without being
 * told; the rest belongs in get_building_guide.
 */
describe('the size of the tool list', () => {
  it('stays small enough for a client that caps it', () => {
    const descs = descriptions();
    for (const [name, d] of descs) expect(d.length, name).toBeLessThanOrEqual(700);
    expect([...descs.values()].reduce((n, d) => n + Buffer.byteLength(d), 0)).toBeLessThan(18_000);
  });
});

describe('content tools', () => {
  const descs = descriptions();
  const configs = registeredConfigs();

  const CONTENT = [
    'list_content_templates',
    'read_content_template',
    'write_content_template',
    'save_content_template',
    'delete_content_template',
    'list_content_records',
    'add_content_records',
    'update_content_record',
    'delete_content_record',
    'publish_content_record',
    'unpublish_content_record',
    // A record's PICTURES. Two, because the callers differ in what they hold — a
    // link versus a file — and neither is a fallback for the other: a chat client
    // has no shell, and a shell has no public URL for a file on its own disk.
    'add_content_image',
    'get_content_image_upload_url'
  ];

  it('registers all thirteen', () => {
    for (const n of CONTENT) expect(descs.has(n), `${n} is not registered`).toBe(true);
  });

  // Asserted EXACTLY, not as a floor: a floor cannot notice a tool that silently
  // stopped registering.
  it('takes the surface to 54 tools', () => {
    // Update this count, and the worker's own count in stateless-mcp.test.ts,
    // whenever a tool is added or removed.
    expect(descs.size).toBe(54);
  });

  it('exposes the collection FILES as two tools, addressed by file name', () => {
    /**
     * TWO rather than four (`read_`/`write_` × two files): the file is a VALUE
     * out of a fixed set, not a switch, so there is no flag to get backwards —
     * which is the reasoning that DID force publish/unpublish into two verbs.
     * The enum spells the names the OWNER sees in their editor, so a model and a
     * founder end up talking about the same thing.
     */
    for (const n of ['read_content_file', 'write_content_file']) {
      expect(descs.has(n), `${n} is not registered`).toBe(true);
    }
    // The write tool has to say where a <style>/<script> does NOT belong, since
    // a template document swallows one silently.
    expect(descs.get('write_content_file')).toMatch(/DROPPED silently/);
  });

  it('every one carries annotations.title — invisible until a Directory submission is rejected', () => {
    for (const n of CONTENT) expect(configs.get(n)?.annotations?.title, n).toBeTruthy();
  });

  it('read_content_template sends the model to the guide rather than carrying the rules', () => {
    expect(descs.get('read_content_template')).toMatch(/get_building_guide/);
  });

  it('add_content_records says it takes many and is all-or-nothing', () => {
    const d = descs.get('add_content_records') ?? '';
    expect(d).toMatch(/array|many/i);
    expect(d).toMatch(/all of them|none/i);
  });

  it('write_content_template names the save tool, since an update does not promote', () => {
    expect(descs.get('write_content_template')).toMatch(/save_content_template/);
  });

  it('names the tag, since no tool places it', () => {
    expect(descs.get('write_content_template')).toMatch(/pepita-content/);
  });
});

/**
 * ⛔ THE METADATA THE CONNECTORS DIRECTORY GRADES, and it is invisible until a
 * submission is rejected.
 *
 * Two separate traps:
 *
 *  - The Directory validator reads `annotations.title`, a DIFFERENT field from the
 *    top-level `Tool.title`.
 *  - `destructiveHint` DEFAULTS TO TRUE, so a safe write that leaves it unset is
 *    advertised as destructive. `publish_content_record` and
 *    `unpublish_content_record` are the easy ones to get wrong — both are one
 *    click to undo, which is exactly why the editor's own toggle has no confirm.
 *
 * A per-tool assertion rather than a spot check: the failure is one tool out of
 * dozens, and nothing else in the suite would notice.
 */
describe('directory-facing annotations', () => {
  const configs = registeredConfigs();

  it('every tool carries annotations.title', () => {
    for (const [name, cfg] of configs) {
      expect(cfg.annotations?.title, name).toBeTruthy();
    }
  });

  // OpenAI's plugin directory refuses a tool that leaves any of the three out.
  it('every tool states all three hints, and no read-only tool is destructive', () => {
    for (const [name, cfg] of configs) {
      for (const hint of ['readOnlyHint', 'destructiveHint', 'openWorldHint'] as const) {
        expect(typeof cfg.annotations?.[hint], `${name} ${hint}`).toBe('boolean');
      }
      if (cfg.annotations?.readOnlyHint) expect(cfg.annotations.destructiveHint, name).toBe(false);
    }
  });

  it('openWorldHint marks exactly the tools that reach outside the account or change what the public gets', () => {
    const open = [...configs].filter(([, c]) => c.annotations?.openWorldHint).map(([n]) => n);
    expect(open.sort()).toEqual([
      'add_content_image',
      'claim_site',
      'create_preview',
      'create_site',
      'create_upload_link',
      'delete_content_record',
      'delete_content_template',
      'delete_email_template',
      'delete_email_template_image',
      'delete_preview',
      'delete_storage_file',
      'delete_video',
      'publish_content_record',
      'publish_site',
      'save_content_template',
      'save_email_template',
      'unpublish_content_record',
      'update_content_record',
      'update_preview',
      'write_content_template',
      'write_email_template'
    ]);
  });

  it('every non-read-only tool states destructiveHint explicitly', () => {
    for (const [name, cfg] of configs) {
      if (cfg.annotations?.readOnlyHint) continue;
      expect(cfg.annotations, name).toHaveProperty('destructiveHint');
    }
  });

  it('replacing what a preview link, an email or a collection shows IS destructive', () => {
    // Each overwrites the version people get, and no tool brings the old one back.
    for (const n of ['update_preview', 'save_email_template', 'save_content_template']) {
      expect(configs.get(n)?.annotations?.destructiveHint, n).toBe(true);
    }
  });

  it('publishing and unpublishing an item are NOT destructive', () => {
    // Both are reversible with the opposite tool, and nothing is deleted either
    // way — the record is untouched, only who can see it changes.
    for (const n of ['publish_content_record', 'unpublish_content_record']) {
      expect(configs.get(n)?.annotations?.destructiveHint, n).toBe(false);
    }
  });
});

/**
 * ⛔ `get_site_status` IS THE FIRST CALL OF A SESSION, and what it OMITS is what a
 * model treats as absent.
 *
 * A model that never learns the site has content collections — it asked for
 * files and reasoned from those — builds links to pages that don't exist. So the
 * overview names every platform feature the site actually uses, and the two tests
 * below pin the two halves of that: what must be in it, and what must NOT.
 *
 * ⛔ NOT the file list. That is `list_site_files`, which is also the one call an
 * agent makes to CHECK a claim — two tools answering one question is two answers
 * that can disagree, and the response would grow with the site.
 */
describe('get_site_status is an overview', () => {
  const overview = {
    createdAt: 1_754_300_000,
    files: { total: 37, changed: 3, deleted: 0, lastEditedAt: Math.round(Date.now() / 1000) - 600 },
    content: [{ name: 'utak', items: 6, drafts: 2 }],
    contentTemplates: [{ name: 'utak', layouts: 4 }],
    forms: [{ name: 'kapcsolat', records: 12 }],
    emailTemplates: ['kapcsolat'],
    videos: 2,
    previews: [{ name: 'en9d', createdAt: 1_754_300_000 }],
    totals: { content: 1, contentTemplates: 1, forms: 1, emailTemplates: 1, previews: 1 }
  };

  async function run(over: Partial<typeof overview> = {}) {
    let out = '';
    const server = {
      registerTool(name: string, _c: unknown, handler: (a: unknown) => Promise<{ content: Array<{ text: string }> }>) {
        if (name === 'get_site_status') {
          handlers.set(name, async () => {
            const r = await handler({ slug: 'acme' });
            out = r.content.map((c) => c.text).join('\n');
          });
        }
      }
    } as unknown as McpServer;
    const handlers = new Map<string, () => Promise<void>>();
    registerTools(server, {
      siteOverview: async () => ({ ...overview, ...over })
    } as unknown as PepitaApi);
    await handlers.get('get_site_status')!();
    return out;
  }

  it('reads ONE aggregate — never the whole site through getTree', async () => {
    // Counting three changed files through getTree would download every file's
    // CONTENT. The fake has no getTree, so using it would throw.
    await expect(run()).resolves.toContain('Files: 37');
  });

  it('names every platform feature the site actually uses', async () => {
    const out = await run();
    expect(out).toMatch(/utak — 6 items, 2 still DRAFT/);
    expect(out).toMatch(/4 layouts/);
    expect(out).toMatch(/kapcsolat — 12 submissions/);
    expect(out).toMatch(/Videos: 2/);
    expect(out).toMatch(/Preview links: en9d/);
  });

  it('stays silent about what the site does NOT have', async () => {
    // Six "(none)" rows would bury the two lines that matter.
    const out = await run({ content: [], contentTemplates: [], forms: [], emailTemplates: [], videos: 0, previews: [] });
    expect(out).not.toMatch(/Content:|Forms:|Videos:|Preview links:/);
    expect(out).toMatch(/Files: 37/);
  });

  it('SAYS when a list was capped, rather than letting it read as complete', async () => {
    // A capped list with nothing said about it is how a model concludes a site has
    // 25 collections when it has 200 — the same "not shown means absent" failure
    // the whole tool exists to prevent, reintroduced by its own summary.
    const out = await run({
      totals: { content: 40, contentTemplates: 1, forms: 1, emailTemplates: 1, previews: 1 }
    });
    expect(out).toMatch(/\(\+39 more\)/);
  });

  it('says nothing about capping when nothing was capped', async () => {
    expect(await run()).not.toMatch(/more\)/);
  });

  it('survives a server that predates `totals` rather than taking the status down', async () => {
    // Two workers, two deploys. A connector newer than the server it talks to reads
    // undefined here — and throwing would lose the WHOLE status to omit a suffix,
    // which is `layoutNames`' lesson verbatim.
    const out = await run({ totals: undefined as never });
    expect(out).toMatch(/Files: 37/);
    expect(out).not.toMatch(/more\)/);
  });

  it('does not print the file list', async () => {
    const out = await run();
    expect(out).not.toMatch(/index\.html/);
  });
});

/**
 * ⛔ A 404 IS AN ANSWER, and this is the whole reason the tool exists.
 *
 * A model can write "read more" links to addresses it never created, and without
 * this tool it cannot tell — nothing it could call answers "does this serve
 * anything". So the ONE case that must not be an error is the one where nothing is
 * there: reported as a failure, a model retries or apologises; reported as a
 * result, it fixes the page that is missing.
 */
describe('read_served_page', () => {
  async function run(reply: Record<string, unknown>) {
    let out = '';
    let err = false;
    const handlers = new Map<string, () => Promise<void>>();
    const server = {
      registerTool(
        name: string,
        _c: unknown,
        handler: (a: unknown) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>
      ) {
        if (name !== 'read_served_page') return;
        handlers.set(name, async () => {
          const r = await handler({ slug: 'acme', path: '/utak/madeira-047d' });
          out = r.content.map((c) => c.text).join('\n');
          err = r.isError === true;
        });
      }
    } as unknown as McpServer;
    registerTools(server, { servedPage: async () => reply } as unknown as PepitaApi);
    await handlers.get('read_served_page')!();
    return { out, err };
  }

  it('reports a 404 as a RESULT, not a failure', async () => {
    const { out, err } = await run({ status: 404, contentType: null, html: null, bytes: 0 });
    expect(err).toBe(false);
    expect(out).toMatch(/nothing is served/);
    expect(out).toContain('/utak/madeira-047d');
  });

  it('hands back the body with its status and type', async () => {
    const { out } = await run({
      status: 200,
      contentType: 'text/html',
      html: '<h1>Madeira</h1>',
      bytes: 16
    });
    expect(out).toContain('<h1>Madeira</h1>');
    expect(out).toMatch(/200 · text\/html/);
  });

  it('says a non-text response WORKED, rather than calling it too large', async () => {
    // `html: null` carries two meanings, and conflating them gives nonsense
    // advice: "ask for a narrower address" about a PNG.
    const { out } = await run({
      status: 200,
      contentType: 'image/webp',
      html: null,
      reason: 'not-text',
      bytes: 40_000
    });
    expect(out).toMatch(/not text/);
    expect(out).toMatch(/the address works/);
    expect(out).not.toMatch(/too large/);
  });

  it('reports a REDIRECT as one, with where it points', async () => {
    /**
     * ⛔ THE CASE TYPE-SNIFFING GETS BACKWARDS. A directory-form 308 carries no
     * Content-Type, so "is this text?" answers no and a sniffing tool would say
     * "served, and it is not text — the address works" about a response whose
     * entire meaning is that the address is NOT where the thing is. The Location
     * is the useful half.
     */
    const { out, err } = await run({
      status: 308,
      contentType: null,
      html: null,
      reason: 'redirect',
      location: '/utak/',
      bytes: 0
    });
    expect(err).toBe(false);
    expect(out).toMatch(/REDIRECTS to \/utak\//);
    expect(out).not.toMatch(/the address works/);
    expect(out).not.toMatch(/too large/);
  });

  it('REFUSES an oversize page rather than truncating it', async () => {
    // A half-delivered document reads as a broken one, so the model would report a
    // defect that is an artifact of our own cutting.
    const { out, err } = await run({
      status: 200,
      contentType: 'text/html',
      html: null,
      reason: 'too-large',
      bytes: 400_000
    });
    expect(err).toBe(false);
    expect(out).toMatch(/too large/);
    expect(out).toMatch(/391 kB/);
  });
});

/**
 * ⛔ THE STRING THAT LEAVES THE TOOL, not the one the shared function returns.
 *
 * The refusal's wording is the feature, and testing only the function that
 * composes it gives false confidence about the surface the model reads.
 * `writeFile` calls `raw()`; if it composed its own message, the app's sentence
 * would reach the model as `write /index.html → 400 {"message":"Use \"index.html\" …"}`:
 * the careful wording delivered inside a status code and a JSON blob. So this
 * tests at the boundary rather than the helper.
 */
function handlers(client: PepitaApi): Map<string, (args: never) => Promise<ToolResult>> {
  const out = new Map<string, (args: never) => Promise<ToolResult>>();
  const server = {
    registerTool(name: string, _config: unknown, handler: (args: never) => Promise<ToolResult>) {
      out.set(name, handler);
    }
  } as unknown as McpServer;
  registerTools(server, client);
  return out;
}

describe('a leading slash, as the model actually sees it', () => {
  /** pepita's own refusal for this path, verbatim, as the API sends it. */
  const serverMessage =
    'Use "index.html" instead of "/index.html": a site path is relative to the site root and never starts with a slash. Retry with the corrected path.';

  const failing = {
    async writeFile() {
      throw new PepitaHttpError(400, serverMessage);
    }
  } as unknown as PepitaApi;

  it('hands the model the correction, not a status code and a JSON blob', async () => {
    const write = handlers(failing).get('write_site_file')!;
    const res = await write({ slug: 'acme', path: '/index.html', content: '<p>x</p>' } as never);
    const text = res.content.map((c) => c.text).join(' ');

    expect(res.isError).toBe(true);
    expect(text).toContain('"index.html"');
    expect(text).toContain('Retry with the corrected path');
    // The regression this pins: the raw envelope the composed message produced.
    expect(text).not.toContain('400');
    expect(text).not.toContain('{"message"');
  });

  /** Same denylist the shared test applies, at the boundary. A model that reads
   *  "invalid" or "cannot" tells its user the PLATFORM refused the write. */
  it('blames nothing and names no product', async () => {
    const write = handlers(failing).get('write_site_file')!;
    const res = await write({ slug: 'acme', path: '/index.html', content: '<p>x</p>' } as never);
    const text = res.content.map((c) => c.text).join(' ').toLowerCase();
    for (const banned of ['invalid', 'cannot', 'not supported', 'rejected', 'pepita']) {
      expect(text).not.toContain(banned);
    }
  });

  /** ⛔ The two READERS must not claim a refusal they do not have: the repair for
   *  a file stored under a leading slash is read → write to the clean path →
   *  delete the old one, and a model told the platform refuses that path would
   *  not attempt it. */
  it('tells readers a file stored that way is still reachable', () => {
    const server = {
      registerTool(name: string, config: { inputSchema?: Record<string, { description?: string }> }) {
        if (name === 'read_site_file' || name === 'delete_site_file') {
          const d = config.inputSchema?.path?.description ?? '';
          expect(d, name).toMatch(/still readable and deletable/i);
          expect(d, name).not.toMatch(/turned down/i);
        }
        if (name === 'write_site_file' || name === 'edit_site_file') {
          const d = config.inputSchema?.path?.description ?? '';
          expect(d, name).toMatch(/turned down/i);
        }
      }
    } as unknown as McpServer;
    registerTools(server, {} as PepitaApi);
  });
});

describe('writing _redirects reports what will not take effect', () => {
  const client = { async writeFile() {} } as unknown as PepitaApi;

  it('lists an ignored line in the write result', async () => {
    const write = handlers(client).get('write_site_file')!;
    const res = await write({ slug: 'acme', path: '_redirects', content: '/a /b\n/c*d /e' } as never);
    const text = res.content.map((c) => c.text).join(' ');
    expect(res.isError).toBeFalsy();
    expect(text).toContain('1 redirect rule ');
    expect(text).toContain('Line 2');
  });

  it('adds nothing for any other file', async () => {
    const write = handlers(client).get('write_site_file')!;
    const res = await write({ slug: 'acme', path: 'index.html', content: '/a /b' } as never);
    expect(res.content.map((c) => c.text).join(' ')).not.toContain('redirect rule');
  });

  it('reports on the spliced content after an edit', async () => {
    const editing = {
      async getTree() {
        return { files: [{ path: '_redirects', encoding: 'utf-8', sha: 's1', content: '/a /b\n' }] };
      },
      async writeFile() {}
    } as unknown as PepitaApi;
    const edit = handlers(editing).get('edit_site_file')!;
    const res = await edit({
      slug: 'acme',
      path: '_redirects',
      old_str: '/a /b',
      new_str: '/a /b\n/c /d 200'
    } as never);
    expect(res.content.map((c) => c.text).join(' ')).toContain('Line 2');
  });
});
