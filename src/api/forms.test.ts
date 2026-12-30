import { describe, it, expect } from 'vitest';
import { makePepitaApi } from '../api';

function apiWith(handler: (url: string) => unknown) {
  const seen: string[] = [];
  const api = makePepitaApi({
    apiBase: 'https://app.test',
    token: 't',
    fetchImpl: (async (input: string) => {
      seen.push(String(input));
      return new Response(JSON.stringify(handler(String(input))), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }) as unknown as typeof fetch
  });
  return { api, seen };
}

describe('listFormCollections', () => {
  it('unwraps the collections array', async () => {
    const { api, seen } = apiWith(() => ({
      collections: [{ name: 'contact', count: 3, lastAt: 2, firstAt: 1 }]
    }));
    await expect(api.listFormCollections('my-site')).resolves.toEqual([
      { name: 'contact', count: 3, lastAt: 2, firstAt: 1 }
    ]);
    expect(seen[0]).toBe('https://app.test/api/v1/sites/my-site/data/form');
  });
});

describe('getFormRecords', () => {
  it('sends NO parameters — the endpoint returns the whole collection', async () => {
    // No branch, no cursor: ingest caps a form at 1000x1000, so every source's
    // rows come together and callers filter locally with filterByBranch.
    const { api, seen } = apiWith(() => ({ fields: ['email'], records: [] }));
    await api.getFormRecords('my-site', 'contact');
    expect(seen[0]).toBe('https://app.test/api/v1/sites/my-site/data/form/contact');
    expect(seen[0]).not.toContain('?');
  });

  it('encodes a slug and a form name that need it', async () => {
    const { api, seen } = apiWith(() => ({ fields: [], records: [] }));
    await api.getFormRecords('my site', 'a/b');
    expect(seen[0]).toContain('/api/v1/sites/my%20site/data/form/a%2Fb');
  });

  it('returns fields and every source\'s records together', async () => {
    const { api } = apiWith(() => ({
      fields: ['email'],
      records: [
        {
          id: 'r1',
          data: { email: 'a@b.c' },
          branch: 'main',
          createdAt: 5,
          emailEligible: true,
          emailOutcome: 'sent'
        },
        {
          id: 'r2',
          data: { email: 'x@y.z' },
          branch: 'editor',
          createdAt: 6,
          emailEligible: false,
          emailOutcome: null
        }
      ]
    }));
    const r = await api.getFormRecords('s', 'contact');
    expect(r.fields).toEqual(['email']);
    expect(r.records).toHaveLength(2);
    // Both sources present in ONE response.
    expect(r.records.map((x) => x.branch)).toEqual(['main', 'editor']);
    expect(r.records[0].emailOutcome).toBe('sent');
  });
});
