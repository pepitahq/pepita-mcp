import { describe, expect, it } from 'vitest';
import { makePepitaApi } from '../api';

/**
 * A POST whose body is a string and whose content-type is missing is sent as
 * `text/plain`, and the app's CSRF rule counts that as a form submission — so the
 * caller gets `403 Cross-site POST requests are forbidden`, an error that
 * names a cross-site request nobody sent, and sends the reader looking anywhere
 * but at a missing header.
 *
 * `raw()` is the SINGLE source of truth for it. That matters to these tests
 * rather than only to the code: if a call site ALSO set the header, deleting
 * the default from `raw()` would change no test's outcome. With the call sites
 * carrying nothing, every assertion below fails if the default is removed,
 * which is the only reason to trust them.
 */
describe('every request with a body carries a content-type', () => {
  function spy() {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    return { seen, api: makePepitaApi({ apiBase: 'https://x', token: 't', fetchImpl }) };
  }

  const ct = (init: RequestInit) => new Headers(init.headers).get('content-type');

  // THE REGRESSION, and the call whose absence of a header is the whole point:
  // nothing between here and `fetch` sets one.
  it('a JSON write gets application/json from raw(), not from its call site', async () => {
    const { seen, api } = spy();
    await api.setContentRecordLive('acme', 'blog', 'r1', true);
    expect(seen).toHaveLength(1);
    expect(ct(seen[0].init)).toBe('application/json');
  });

  it('holds for a write with a larger body too', async () => {
    const { seen, api } = spy();
    await api.addContentRecords('acme', 'blog', [{ title: 'a' }]);
    expect(ct(seen[0].init)).toBe('application/json');
  });

  it('leaves the authorization header alone', async () => {
    const { seen, api } = spy();
    await api.setContentRecordLive('acme', 'blog', 'r1', false);
    expect(new Headers(seen[0].init.headers).get('authorization')).toBe('Bearer t');
  });

  // The condition is `typeof body === 'string'`, and this is the call that proves
  // it has to be: an image upload sends BYTES, which must not be labelled JSON.
  // It needs no protection either — a binary body is not one of the three types
  // the CSRF rule treats as a form.
  it('never labels a binary body as JSON', async () => {
    const { seen, api } = spy();
    await api.uploadTemplateImage('acme', 'tpl1', 'hero.jpg', new Uint8Array([1, 2, 3]));
    expect(ct(seen[0].init)).toBeNull();
  });

  it('adds nothing to a GET, which has no body to describe', async () => {
    const { seen, api } = spy();
    await api.listSites();
    expect(ct(seen[0].init)).toBeNull();
  });
});

/**
 * ⛔ THE HEADER THAT DECIDES WHETHER AN ERROR MESSAGE ARRIVES AT ALL.
 *
 * SvelteKit's `error()` negotiates on `Accept`: with `application/json` the body
 * is `{"message":"…"}`, and WITHOUT the header it renders the full HTML error
 * page with the message buried in a `<title>` and an `<h1>`. Without `Accept`,
 * every 4xx and 5xx arrives as a wrapped HTML document — `httpError`'s parse
 * fails on it and falls back to `verb → status <!doctype html>…`, which is what
 * the model then reads.
 *
 * It is easy to miss: curl sends `Accept: * / *` by default and THAT gets JSON,
 * so a hand check from a terminal looks correct while the real client does not.
 */
describe('every request asks for a JSON error body', () => {
  function spy() {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    return { seen, api: makePepitaApi({ apiBase: 'https://x', token: 't', fetchImpl }) };
  }
  const accept = (init: RequestInit) => new Headers(init.headers).get('accept');

  it('sets it on a GET', async () => {
    const { seen, api } = spy();
    await api.listSites();
    expect(accept(seen[0].init)).toBe('application/json');
  });

  it('sets it on a write, which is where the wording matters most', async () => {
    const { seen, api } = spy();
    await api.writeFile('acme', 'index.html', '<p>x</p>', 'utf-8');
    expect(accept(seen[0].init)).toBe('application/json');
  });

  it('sets it on a DELETE', async () => {
    const { seen, api } = spy();
    await api.deleteFile('acme', 'index.html');
    expect(accept(seen[0].init)).toBe('application/json');
  });
});

/**
 * The delivery end of the same story: given the JSON body the header now brings
 * back, the caller must receive the SERVER'S sentence and nothing around it.
 */
describe('an error body reaches the caller as the server wrote it', () => {
  it('unwraps `message` rather than quoting the envelope', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ message: 'Use "index.html" instead of "/index.html".' }), {
        status: 400,
        headers: { 'content-type': 'application/json' }
      })) as unknown as typeof fetch;
    const api = makePepitaApi({ apiBase: 'https://x', token: 't', fetchImpl });
    await expect(api.writeFile('acme', '/index.html', '<p>x</p>', 'utf-8')).rejects.toThrow(
      'Use "index.html" instead of "/index.html".'
    );
  });

  it('keeps a non-JSON body legible instead of losing it', async () => {
    const fetchImpl = (async () =>
      new Response('upstream exploded', { status: 502 })) as unknown as typeof fetch;
    const api = makePepitaApi({ apiBase: 'https://x', token: 't', fetchImpl });
    await expect(api.writeFile('acme', 'index.html', '<p>x</p>', 'utf-8')).rejects.toThrow(
      /upstream exploded/
    );
  });
});
