import { describe, it, expect } from 'vitest';
import type { PepitaApi } from '../platform';
import {
  runAddContentImage,
  runAddContentRecords,
  runContentImageUploadUrl,
  runDeleteContentTemplate,
  runListContentRecords,
  runListContentTemplates,
  runReadContentTemplate,
  runSaveContentTemplate,
  runWriteContentTemplate
} from './content-tools';

/** Any method not overridden throws, so "it called an endpoint it should not
 *  have" is a hard failure rather than an undefined read. */
function fake(over: Record<string, unknown>): PepitaApi {
  return new Proxy({} as PepitaApi, {
    get: (_t, prop) =>
      prop in over
        ? over[prop as string]
        : () => {
            throw new Error(`unexpected call: ${String(prop)}`);
          }
  });
}

const meta = (name: string, id = 'i1', variants: Record<string, string | null> = {}) => ({
  id,
  name,
  sha: 's',
  sizeBytes: 10,
  cssKey: null,
  variants
});
const wire = (id: string, slug: string | null, title: string) => ({
  id,
  slug,
  data: { title },
  createdAtMs: 1_754_300_000_000,
  updatedAtMs: 1_754_300_000_000
});

describe('runReadContentTemplate', () => {
  it('reads the SOURCE, and never a by-name render body', async () => {
    const calls: string[] = [];
    const api = fake({
      listContentTemplates: async () => {
        calls.push('list');
        return [meta('blog')];
      },
      readContentTemplateSource: async (_s: string, id: string) => {
        calls.push(`source:${id}`);
        return '<!doctype html><head><style>a{}</style></head><body><article/></body>';
      }
    });
    const out = await runReadContentTemplate(api, 'acme', 'blog');
    expect(out).toContain('<style>');
    expect(calls).toEqual(['list', 'source:i1']);
  });

  it('does NOT append the authoring contract — that is the guide on this surface', async () => {
    const api = fake({
      listContentTemplates: async () => [meta('blog')],
      readContentTemplateSource: async () => '<article/>'
    });
    const out = await runReadContentTemplate(api, 'acme', 'blog');
    expect(out).not.toMatch(/HOW TO WRITE A CONTENT TEMPLATE/);
    expect(out).toMatch(/get_building_guide/);
  });

  it('enumerates the collections that DO exist on a miss', async () => {
    const api = fake({ listContentTemplates: async () => [meta('menu'), meta('team', 'i2')] });
    await expect(runReadContentTemplate(api, 'acme', 'blog')).rejects.toThrow(/menu, team/);
  });
});

describe('runWriteContentTemplate', () => {
  it('creates AND saves a new collection in one call', async () => {
    const calls: string[] = [];
    const api = fake({
      listContentTemplates: async () => [],
      createContentTemplate: async (_s: string, name: string, html?: string) => {
        calls.push(`create:${name}:${html ?? 'none'}`);
        return { id: 'i9', sha: 's9' };
      }
    });
    const out = await runWriteContentTemplate(api, { slug: 'acme', name: 'blog', html: '<article/>' });
    expect(calls).toEqual(['create:blog:<article/>']);
    expect(out).toMatch(/saved/i);
    expect(out).not.toMatch(/save_content_template/);
  });

  it('writes only the working copy for an existing collection, and names the save tool', async () => {
    const calls: string[] = [];
    const api = fake({
      listContentTemplates: async () => [meta('blog')],
      writeContentTemplate: async (_s: string, id: string) => {
        calls.push(`write:${id}`);
      }
    });
    const out = await runWriteContentTemplate(api, { slug: 'acme', name: 'blog', html: '<article/>' });
    expect(calls).toEqual(['write:i1']);
    expect(out).toMatch(/save_content_template/);
  });

  it('tells the model to place the tag, since no tool does that', async () => {
    const api = fake({
      listContentTemplates: async () => [],
      createContentTemplate: async () => ({ id: 'i9', sha: 's9' })
    });
    const out = await runWriteContentTemplate(api, { slug: 'acme', name: 'blog', html: '<article/>' });
    expect(out).toContain('<pepita-content mode="list" name="blog">');
    expect(out).toMatch(/write_site_file/);
  });
});

describe('runSaveContentTemplate', () => {
  it('reports nothing-pending as an outcome, not a failure', async () => {
    const api = fake({
      listContentTemplates: async () => [meta('blog')],
      saveContentTemplate: async () => ({ saved: false })
    });
    await expect(runSaveContentTemplate(api, 'acme', 'blog')).resolves.toMatch(/no unsaved/i);
  });
});

describe('runDeleteContentTemplate', () => {
  it('says the items survive and the page section stops rendering', async () => {
    const api = fake({
      listContentTemplates: async () => [meta('blog')],
      deleteContentTemplate: async () => undefined
    });
    const out = await runDeleteContentTemplate(api, 'acme', 'blog');
    expect(out).toMatch(/items are KEPT/);
    expect(out).toContain('<pepita-content name="blog">');
  });
});

describe('runListContentRecords', () => {
  it('passes oldest through and never a limit', async () => {
    let seen: unknown;
    const api = fake({
      getContentRecords: async (_s: string, _n: string, opts: unknown) => {
        seen = opts;
        return { records: [wire('r1', 'soup-1111', 'Soup')], total: 1, oldestFirst: true };
      }
    });
    await runListContentRecords(api, { slug: 'acme', name: 'blog', oldest: true });
    expect(seen).toEqual({ oldest: true });
  });

  it('states the total so the model knows there is more than the page', async () => {
    const api = fake({
      getContentRecords: async () => ({
        records: [wire('r1', 'soup-1111', 'Soup')],
        total: 250,
        oldestFirst: false
      })
    });
    const out = await runListContentRecords(api, { slug: 'acme', name: 'blog' });
    expect(out).toContain('250');
    expect(out).toContain('r1');
    // And it must say how to reach the rest, since no limit argument exists.
    expect(out).toMatch(/oldest/);
  });

  it('points at add_content_records when the collection is empty', async () => {
    const api = fake({
      getContentRecords: async () => ({ records: [], total: 0, oldestFirst: false })
    });
    await expect(runListContentRecords(api, { slug: 'acme', name: 'blog' })).resolves.toMatch(
      /add_content_records/
    );
  });
});

describe('runAddContentRecords', () => {
  it('refuses a non-array rather than sending it', async () => {
    const api = fake({});
    await expect(
      runAddContentRecords(api, { slug: 'acme', name: 'blog', records: { title: 'x' } as never })
    ).rejects.toThrow(/array/i);
  });

  it('returns every created address, because pepita mints the suffix', async () => {
    const api = fake({
      addContentRecords: async () => ({
        records: [
          { id: 'r1', slug: 'soup-1111' },
          { id: 'r2', slug: 'stew-2222' }
        ],
        hasTemplate: true
      })
    });
    const out = await runAddContentRecords(api, {
      slug: 'acme',
      name: 'blog',
      records: [{ title: 'Soup' }, { title: 'Stew' }]
    });
    expect(out).toContain('soup-1111');
    expect(out).toContain('r2');
  });

  // New items are DRAFTS. Telling a model they are "live on the site, no publish
  // step" is the worst kind of wrong: a model that believes it reports the job
  // done and stops, leaving the owner with content nobody can see.
  it('says the items are drafts, so a model does not report them as published', async () => {
    const api = fake({
      addContentRecords: async () => ({ records: [{ id: 'r1', slug: 'a-1111' }], hasTemplate: true })
    });
    const out = await runAddContentRecords(api, {
      slug: 'acme',
      name: 'blog',
      records: [{ title: 'a' }]
    });
    expect(out).toMatch(/draft/i);
    expect(out).not.toMatch(/no publish step/i);
  });

  /**
   * THE MISSING-LAYOUT ADVISORY, BOTH WAYS ROUND — and the pair is the point,
   * because the gate is `=== false` and the failure mode of getting it wrong is
   * invisible in the happy case.
   *
   * A record may be written into a collection with no layout. Nothing then
   * stops a typo'd name from silently becoming a
   * second, empty collection — so this line is the only thing that tells a model
   * the items it just wrote render nowhere.
   */
  it('says so when the collection has no layout', async () => {
    const api = fake({
      addContentRecords: async () => ({
        records: [{ id: 'r1', slug: 'a-1111' }],
        hasTemplate: false
      })
    });
    const out = await runAddContentRecords(api, {
      slug: 'acme',
      name: 'blog',
      records: [{ title: 'a' }]
    });
    expect(out).toMatch(/no layout yet/);
    expect(out).toMatch(/write_content_template/);
  });

  // The other half of the gate: an older pepita-app omits `hasTemplate` entirely,
  // so a falsiness check would print the advisory after EVERY successful add and
  // send models chasing a layout that is already there.
  it('says nothing about layouts when the server does not report the flag', async () => {
    const api = fake({
      addContentRecords: async () => ({ records: [{ id: 'r1', slug: 'a-1111' }] })
    });
    const out = await runAddContentRecords(api, {
      slug: 'acme',
      name: 'blog',
      records: [{ title: 'a' }]
    });
    expect(out).not.toMatch(/no layout/);
  });
});

describe('runListContentTemplates', () => {
  it('points at write_content_template when there are none', async () => {
    const api = fake({ listContentTemplates: async () => [] });
    await expect(runListContentTemplates(api, 'acme')).resolves.toMatch(/write_content_template/);
  });
});

/**
 * LAYOUTS.
 *
 * Two things are worth pinning here above all else. First, that a layout write
 * NEVER goes through `createContentTemplate` — that call creates a whole second
 * collection, and reaching it by mistyping a layout would leave the owner with an
 * empty collection nothing renders and no error anywhere. Second, that the DEFAULT
 * layout is addressed by OMITTING the argument, so every existing call site keeps
 * meaning what it always meant.
 */
describe('layouts', () => {
  it('reads a named layout through open, and says which one it read', async () => {
    const calls: string[] = [];
    const api = fake({
      listContentTemplates: async () => [meta('recept', 'i1', { kartya: 'style-a1.css' })],
      readContentTemplateSource: async (_s: string, id: string, layout?: string | null) => {
        calls.push(`source:${id}:${layout ?? 'default'}`);
        return '<article/>';
      }
    });
    const out = await runReadContentTemplate(api, 'acme', 'recept', 'kartya');
    expect(calls).toEqual(['source:i1:kartya']);
    expect(out).toContain('layout: kartya');
  });

  it('says "default" when no layout is asked for, and forwards none', async () => {
    const calls: string[] = [];
    const api = fake({
      listContentTemplates: async () => [meta('recept', 'i1', { kartya: null })],
      readContentTemplateSource: async (_s: string, _id: string, layout?: string | null) => {
        calls.push(String(layout));
        return '<article/>';
      }
    });
    const out = await runReadContentTemplate(api, 'acme', 'recept');
    expect(out).toContain('layout: default');
    expect(calls).toEqual(['undefined']);
  });

  it('names the layouts that DO exist on a miss', async () => {
    const api = fake({
      listContentTemplates: async () => [meta('recept', 'i1', { kartya: null, sor: null })]
    });
    await expect(runReadContentTemplate(api, 'acme', 'recept', 'nope')).rejects.toThrow(
      /kartya, sor/
    );
  });

  it('creates an UNKNOWN layout through createContentLayout, never createContentTemplate', async () => {
    const calls: string[] = [];
    const api = fake({
      listContentTemplates: async () => [meta('recept')],
      createContentLayout: async (_s: string, id: string, layout: string) => {
        calls.push(`create:${id}:${layout}`);
      }
    });
    const out = await runWriteContentTemplate(api, {
      slug: 'acme',
      name: 'recept',
      html: '<article/>',
      layout: 'kartya'
    });
    expect(calls).toEqual(['create:i1:kartya']);
    // Created AND saved, like a brand-new collection: there is no working copy to
    // write into yet, so telling the model to save would spend a call for nothing.
    expect(out).toMatch(/Created and saved/);
    expect(out).toContain('variant="kartya"');
  });

  it('writes an EXISTING layout as a working copy and asks for a save', async () => {
    const calls: string[] = [];
    const api = fake({
      listContentTemplates: async () => [meta('recept', 'i1', { kartya: null })],
      writeContentTemplate: async (_s: string, id: string, _h: string, layout?: string | null) => {
        calls.push(`write:${id}:${layout}`);
      }
    });
    const out = await runWriteContentTemplate(api, {
      slug: 'acme',
      name: 'recept',
      html: '<article/>',
      layout: 'kartya'
    });
    expect(calls).toEqual(['write:i1:kartya']);
    expect(out).toMatch(/save_content_template/);
  });

  it('refuses a layout on a collection that does not exist yet', async () => {
    // The dangerous alternative is creating the collection as a side effect: a
    // mistyped name would then look like success and render nowhere.
    const api = fake({ listContentTemplates: async () => [] });
    await expect(
      runWriteContentTemplate(api, {
        slug: 'acme',
        name: 'recpet',
        html: '<article/>',
        layout: 'kartya'
      })
    ).rejects.toThrow(/create the collection first/i);
  });

  it('saves one layout by name', async () => {
    const calls: string[] = [];
    const api = fake({
      listContentTemplates: async () => [meta('recept', 'i1', { kartya: null })],
      saveContentTemplate: async (_s: string, id: string, layout?: string | null) => {
        calls.push(`save:${id}:${layout}`);
        return { saved: true, sha: 'x' };
      }
    });
    const out = await runSaveContentTemplate(api, 'acme', 'recept', 'kartya');
    expect(calls).toEqual(['save:i1:kartya']);
    expect(out).toMatch(/"kartya" layout/);
  });

  it('deletes ONE layout and says the collection survives', async () => {
    const calls: string[] = [];
    const api = fake({
      listContentTemplates: async () => [meta('recept', 'i1', { kartya: null })],
      deleteContentTemplate: async (_s: string, id: string, layout?: string | null) => {
        calls.push(`del:${id}:${layout}`);
      }
    });
    const out = await runDeleteContentTemplate(api, 'acme', 'recept', 'kartya');
    expect(calls).toEqual(['del:i1:kartya']);
    expect(out).toMatch(/other\s+layouts are untouched/);
  });

  it('deleting the TEMPLATE says every layout goes with it, and names them', async () => {
    const api = fake({
      listContentTemplates: async () => [meta('recept', 'i1', { kartya: null, sor: null })],
      deleteContentTemplate: async () => {}
    });
    const out = await runDeleteContentTemplate(api, 'acme', 'recept');
    expect(out).toMatch(/2 of its extra layouts \(kartya, sor\)/);
    expect(out).toMatch(/items are KEPT/);
  });

  it('lists the default beside the named ones', async () => {
    const api = fake({
      listContentTemplates: async () => [
        meta('recept', 'i1', { kartya: null }),
        meta('blog', 'i2')
      ]
    });
    const out = await runListContentTemplates(api, 'acme');
    expect(out).toMatch(/recept —.*layouts: default, kartya/);
    // A template with no extra layouts still says "default", so a model always has
    // a word for the shape it can already write.
    expect(out).toMatch(/blog —.*layouts: default/);
  });

  it('survives a server that predates the registry', async () => {
    // The connector talks to whatever pepita-app is deployed. An older server's
    // meta carries no `variants` at all, and Object.keys(undefined) would
    // take the whole listing down rather than omit a line.
    const api = fake({
      listContentTemplates: async () => [{ id: 'i1', name: 'blog', sha: 's', sizeBytes: 10, cssKey: null }]
    });
    await expect(runListContentTemplates(api, 'acme')).resolves.toMatch(/layouts: default/);
  });
});

/**
 * A RECORD'S PICTURES.
 *
 * Two tools because the callers differ in what they hold — a link versus a file —
 * and the tests pin that neither quietly does the other's job. The `{{image:}}`
 * field accepts only a pepita address, so what both must produce is that address
 * and a plain instruction to write it verbatim.
 */
describe('content images', () => {
  it('passes the URL to the server and reports the address back', async () => {
    const calls: string[] = [];
    const api = fake({
      addContentImageFromUrl: async (_s: string, name: string, url: string) => {
        calls.push(`${name}:${url}`);
        return '/__pepita/content-image/3f2a91b7-4c8d-4e1f-9a02-7b5c6d8e0f13.webp';
      }
    });
    const out = await runAddContentImage(api, {
      slug: 'acme',
      name: 'recept',
      url: 'https://example.com/hero.jpg'
    });
    // ⛔ NOT FETCHED HERE. A caller of this code may run on the user's own
    // machine — a fetch there would reach their own network from inside it.
    // The server does it.
    expect(calls).toEqual(['recept:https://example.com/hero.jpg']);
    expect(out).toContain('/__pepita/content-image/');
    expect(out).toMatch(/verbatim/);
    // The picture is stored; the record is not. Saying so is the difference
    // between a model stopping here and a model finishing the job.
    expect(out).toMatch(/RECORD is what still has to be written/);
  });

  it('hands back a ready-to-run command and says what the reply carries', async () => {
    const api = fake({
      contentImageUploadTicket: async () => ({
        uploadUrl: 'https://app.pepita.dev/api/v1/sites/acme/data/content/recept/images?__pepita_up=tok',
        expiresAt: Date.now() + 10 * 60 * 1000,
        maxBytes: 5 * 1024 * 1024,
        contentType: 'application/octet-stream',
        example:
          'curl -X POST -H \'Content-Type: application/octet-stream\' --data-binary @<file> "https://app.pepita.dev/x?__pepita_up=tok"'
      })
    });
    const out = await runContentImageUploadUrl(api, { slug: 'acme', name: 'recept' });
    expect(out).toContain('curl -X POST');
    expect(out).toMatch(/5 MB/);
    expect(out).toMatch(/10 minutes/);
    // A model with no shell must know what to do instead of failing silently.
    expect(out).toMatch(/give the line above to the person/i);
  });

  it('states the content-type IN WORDS, not only inside the example command', () => {
    /**
     * ⛔ THE FAILURE THIS PINS: a model that writes its own invocation reaches for
     * `curl --data-binary`, which defaults to a FORM content-type and sends no
     * Origin — and the app's cross-site-form guard then answers 403 before the
     * ticket is read, naming a form submission nobody sent. The example carries
     * the header; this sentence is what survives being paraphrased into some
     * other command.
     */
    const api = fake({
      contentImageUploadTicket: async () => ({
        uploadUrl: 'https://app.pepita.dev/x?__pepita_up=tok',
        expiresAt: Date.now() + 10 * 60 * 1000,
        maxBytes: 5 * 1024 * 1024,
        contentType: 'application/octet-stream',
        example: 'curl -X POST -H \'Content-Type: application/octet-stream\' --data-binary @<f> "…"'
      })
    });
    return runContentImageUploadUrl(api, { slug: 'acme', name: 'recept' }).then((out) => {
      expect(out).toMatch(/Content-Type: application\/octet-stream/);
      expect(out).toMatch(/form content-type is refused/i);
    });
  });
});
