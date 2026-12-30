import { describe, it, expect } from 'vitest';
import { makePepitaApi } from '../api';

/** Records every request and answers from a canned table keyed `METHOD path`. */
function fakeFetch(table: Record<string, { status?: number; body: unknown }>) {
  const calls: string[] = [];
  const impl = async (url: string, init?: RequestInit): Promise<Response> => {
    const path = new URL(url).pathname;
    const key = `${init?.method ?? 'GET'} ${path}`;
    calls.push(key);
    const hit = table[key];
    if (!hit) return new Response('no route', { status: 404 });
    return new Response(JSON.stringify(hit.body), {
      status: hit.status ?? 200,
      headers: { 'content-type': 'application/json' }
    });
  };
  return { calls, impl };
}

const client = (table: Parameters<typeof fakeFetch>[0]) => {
  const { calls, impl } = fakeFetch(table);
  return {
    calls,
    api: makePepitaApi({ apiBase: 'https://app.test', token: 't', fetchImpl: impl as unknown as typeof fetch })
  };
};

/** A client whose fetch records the request BODY rather than routing on a path. */
const bodyRecorder = (answer: unknown, status = 200) => {
  const seen: string[] = [];
  const searches: string[] = [];
  const impl = async (url: string, init?: RequestInit): Promise<Response> => {
    seen.push(String(init?.body ?? ''));
    searches.push(new URL(url).search);
    return new Response(JSON.stringify(answer), {
      status,
      headers: { 'content-type': 'application/json' }
    });
  };
  return {
    seen,
    searches,
    api: makePepitaApi({ apiBase: 'https://app.test', token: 't', fetchImpl: impl as unknown as typeof fetch })
  };
};

describe('content template client methods', () => {
  it('lists templates', async () => {
    const { api } = client({
      'GET /api/v1/sites/acme/templates/content': {
        body: { templates: [{ id: 'i1', name: 'blog', sha: 's', sizeBytes: 12, cssKey: null }] }
      }
    });
    expect(await api.listContentTemplates('acme')).toEqual([
      { id: 'i1', name: 'blog', sha: 's', sizeBytes: 12, cssKey: null }
    ]);
  });

  it('reads the SOURCE through open, never by-name', async () => {
    const { api, calls } = client({
      'POST /api/v1/sites/acme/templates/content/i1/open': {
        body: { ok: true, html: '<!doctype html><head><style>a{}</style></head><body><article/></body>' }
      }
    });
    const html = await api.readContentTemplateSource('acme', 'i1');
    expect(html).toContain('<style>');
    expect(calls).toEqual(['POST /api/v1/sites/acme/templates/content/i1/open']);
    expect(calls.some((c) => c.includes('by-name'))).toBe(false);
  });

  it('reports nothing-pending as an outcome, not an error', async () => {
    const { api } = client({
      'POST /api/v1/sites/acme/templates/content/i1/save': { body: { saved: false } }
    });
    expect(await api.saveContentTemplate('acme', 'i1')).toEqual({ saved: false });
  });

  it('sends html on create when given, and omits the key when not', async () => {
    const { api, seen } = bodyRecorder({ id: 'i1', sha: 's' }, 201);
    await api.createContentTemplate('acme', 'blog', '<article/>');
    await api.createContentTemplate('acme', 'menu');
    expect(JSON.parse(seen[0])).toEqual({ name: 'blog', html: '<article/>' });
    // An ABSENT key, not an empty string: the server's "no html means seed the
    // starter" branch reads absence.
    expect(JSON.parse(seen[1])).toEqual({ name: 'menu' });
  });

  it('writes the working copy with no CAS token', async () => {
    const { api, seen } = bodyRecorder({ ok: true });
    await api.writeContentTemplate('acme', 'i1', '<article/>');
    expect(JSON.parse(seen[0])).toEqual({ html: '<article/>' });
  });
});

describe('content record client methods', () => {
  it('lists collections', async () => {
    const { api } = client({
      'GET /api/v1/sites/acme/data/content': { body: { collections: [{ name: 'blog', count: 0 }] } }
    });
    expect(await api.listContentCollections('acme')).toEqual([{ name: 'blog', count: 0 }]);
  });

  it('forwards limit and oldest as query parameters', async () => {
    const { api, searches } = bodyRecorder({ records: [], total: 0, oldestFirst: true });
    await api.getContentRecords('acme', 'blog', { limit: 25, oldest: true });
    expect(searches[0]).toBe('?limit=25&oldest=1');
  });

  it('omits absent options rather than sending defaults', async () => {
    const { api, searches } = bodyRecorder({ records: [], total: 0, oldestFirst: false });
    await api.getContentRecords('acme', 'blog');
    expect(searches[0]).toBe('');
  });

  it('posts an import to the batch route and returns the created addresses', async () => {
    const { api, calls } = client({
      'POST /api/v1/sites/acme/data/content/blog/batch': {
        status: 201,
        body: {
          records: [
            { id: 'r1', slug: 'a-1111' },
            { id: 'r2', slug: 'b-2222' }
          ],
          hasTemplate: true
        }
      }
    });
    // THE WHOLE ENVELOPE, not `.records` — the method doesn't unwrap, so that
    // `hasTemplate` can reach a consumer at all.
    expect(await api.addContentRecords('acme', 'blog', [{ title: 'a' }, { title: 'b' }])).toEqual({
      records: [
        { id: 'r1', slug: 'a-1111' },
        { id: 'r2', slug: 'b-2222' }
      ],
      hasTemplate: true
    });
    expect(calls).toEqual(['POST /api/v1/sites/acme/data/content/blog/batch']);
  });

  it('wraps a single-record update in the data key the route reads', async () => {
    const { api, seen } = bodyRecorder({ ok: true });
    await api.putContentRecord('acme', 'blog', 'r1', { title: 'x' });
    expect(JSON.parse(seen[0])).toEqual({ data: { title: 'x' } });
  });
});
