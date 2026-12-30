import { describe, it, expect } from 'vitest';
import { makePepitaApi, PepitaHttpError } from '../api';

function apiWith(answer: (url: string, init: RequestInit) => Response) {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const api = makePepitaApi({
    apiBase: 'https://app.test',
    token: 't',
    fetchImpl: (async (input: string, init: RequestInit) => {
      seen.push({ url: String(input), init });
      return answer(String(input), init);
    }) as unknown as typeof fetch
  });
  return { api, seen };
}

const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

describe('listStorageFiles', () => {
  it('reads the files and the usage from the storage route', async () => {
    const body = {
      files: [
        {
          id: 'a1',
          name: 'pricelist.pdf',
          size: 31_000_000,
          contentType: 'application/pdf',
          url: 'https://cdn.pepita.dev/aaa/bbb/ccc/a1/pricelist.pdf',
          createdAt: 1_700_000_000,
          uploadedBy: 'Alex'
        }
      ],
      usage: { usedBytes: 31_000_000, limitBytes: 1024 ** 3 }
    };
    const { api, seen } = apiWith(() => json(body));
    await expect(api.listStorageFiles('my site')).resolves.toEqual(body);
    expect(seen[0].url).toBe('https://app.test/api/v1/sites/my%20site/storage');
  });
});

describe('createUploadRequest', () => {
  it('POSTs the request as JSON and answers the ticket', async () => {
    const ticket = {
      id: 'f'.repeat(32),
      url: `https://app.test/upload/${'f'.repeat(32)}`,
      expiresAt: 1_700_000_000_000,
      target: 'storage',
      apiBase: `https://app.test/api/v1/upload-requests/${'f'.repeat(32)}`
    };
    const { api, seen } = apiWith(() => json(ticket));
    const body = { target: 'storage' as const, ask: 'The price list', slots: [{ label: 'Price list', accept: ['pdf'] }] };
    await expect(api.createUploadRequest('acme', body)).resolves.toEqual(ticket);
    expect(seen[0].url).toBe('https://app.test/api/v1/sites/acme/upload-requests');
    expect(seen[0].init.method).toBe('POST');
    expect(JSON.parse(String(seen[0].init.body))).toEqual(body);
    // A form content-type would be refused by the cross-site guard before the route.
    expect(new Headers(seen[0].init.headers).get('content-type')).toBe('application/json');
  });

  it("surfaces the app's own refusal and code", async () => {
    const { api } = apiWith(() =>
      json({ message: 'Storage is full', code: 'limit_reached', key: 'storageBytes' }, 403)
    );
    const err = await api.createUploadRequest('acme', {}).catch((e) => e);
    expect(err).toBeInstanceOf(PepitaHttpError);
    expect(err.message).toBe('Storage is full');
    expect(err.code).toBe('limit_reached');
  });
});

describe('deleteStorageFile', () => {
  it('DELETEs the file and accepts a bodiless 204', async () => {
    const { api, seen } = apiWith(() => new Response(null, { status: 204 }));
    await expect(api.deleteStorageFile('acme', 'a/1')).resolves.toBeUndefined();
    expect(seen[0].url).toBe('https://app.test/api/v1/sites/acme/storage/a%2F1');
    expect(seen[0].init.method).toBe('DELETE');
  });

  it('throws the server message on a refusal', async () => {
    const { api } = apiWith(() => json({ message: 'not found' }, 404));
    await expect(api.deleteStorageFile('acme', 'x')).rejects.toThrow('not found');
  });
});
