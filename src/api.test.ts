import { describe, expect, it } from 'vitest';
import { makePepitaApi } from './api';
import { refuseDotSegments } from './api/client';

// getTree's branch is the whole "which version am I reading" contract. No
// branch MUST mean the working copy — and it must NOT send a `develop` branch,
// which does not exist.
describe('PepitaApi.getTree branch', () => {
  function captureUrl() {
    let url = '';
    const fetchImpl = (async (u: string) => {
      url = u;
      return new Response(JSON.stringify({ headSha: 'x', branch: 'main', files: [], deletions: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }) as typeof fetch;
    return { get: () => url, fetchImpl };
  }

  it('no branch → the working copy, with NO ?branch= param (never develop)', async () => {
    const { get, fetchImpl } = captureUrl();
    const api = makePepitaApi({ apiBase: 'https://app.example', token: 't', fetchImpl });
    await api.getTree('my-site');
    expect(get()).toBe('https://app.example/api/v1/sites/my-site/tree');
    expect(get()).not.toContain('branch');
  });

  it('`main` → the published tree', async () => {
    const { get, fetchImpl } = captureUrl();
    const api = makePepitaApi({ apiBase: 'https://app.example', token: 't', fetchImpl });
    await api.getTree('my-site', 'main');
    expect(get()).toBe('https://app.example/api/v1/sites/my-site/tree?branch=main');
  });

  it('a preview name → that preview', async () => {
    const { get, fetchImpl } = captureUrl();
    const api = makePepitaApi({ apiBase: 'https://app.example', token: 't', fetchImpl });
    await api.getTree('my-site', 'a3k9');
    expect(get()).toBe('https://app.example/api/v1/sites/my-site/tree?branch=a3k9');
  });
});

// createSite's body IS the creation contract: the server defaults anything
// omitted, so what this client sends (and doesn't) decides a new site's flags.

function captureCreateSiteCalls() {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : {} });
    return new Response(
      JSON.stringify({ slug: 's-1234', liveUrl: 'https://s-1234.pepita.page' }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe('createSite request body', () => {
  it('sends only the name when no flags are given — the server owns the defaults', async () => {
    const { calls, fetchImpl } = captureCreateSiteCalls();
    const api = makePepitaApi({ apiBase: 'https://app.example', token: 't', fetchImpl });
    await api.createSite('My Site');
    expect(calls[0].body).toEqual({ name: 'My Site' });
  });

  it('passes both flags through when set', async () => {
    const { calls, fetchImpl } = captureCreateSiteCalls();
    const api = makePepitaApi({ apiBase: 'https://app.example', token: 't', fetchImpl });
    await api.createSite('My Site', { embeddable: true, aiVisible: false });
    expect(calls[0].body).toEqual({ name: 'My Site', embeddable: true, aiVisible: false });
  });

  it('never sends allowAnalytics — analytics is mandatory at creation', async () => {
    const { calls, fetchImpl } = captureCreateSiteCalls();
    const api = makePepitaApi({ apiBase: 'https://app.example', token: 't', fetchImpl });
    await api.createSite('My Site', { embeddable: true });
    expect(Object.keys(calls[0].body)).not.toContain('allowAnalytics');
  });
});

describe('PepitaApi.updatePreview', () => {
  it('POSTs to /api/v1/sites/<slug>/previews/<name> and returns the new head', async () => {
    let captured: { url: string; init: RequestInit } | null = null;
    const api = makePepitaApi({ apiBase: 'https://app.example', token: 'tok',
      fetchImpl: (async (url: string, init: RequestInit) => { captured = { url, init }; return new Response(JSON.stringify({ name: 'k3v7', url: 'https://s--k3v7.pepita.page', sha: 'newsha' }), { status: 200, headers: { 'content-type': 'application/json' } }); }) as typeof fetch });
    const r = await api.updatePreview('my-site', 'k3v7');
    expect(r.sha).toBe('newsha');
    expect(captured!.url).toBe('https://app.example/api/v1/sites/my-site/previews/k3v7');
    expect(captured!.init.method).toBe('POST');
    expect(new Headers(captured!.init.headers).get('authorization')).toBe('Bearer tok');
  });
});


describe('buildingGuide', () => {
  it('GETs one topic and returns the text', async () => {
    const calls: string[] = [];
    const api = makePepitaApi({
      apiBase: 'https://app.example',
      token: 't',
      fetchImpl: (async (url: string) => {
        calls.push(url);
        return new Response('# Forms', { headers: { 'content-type': 'text/plain' } });
      }) as typeof fetch
    });
    expect(await api.buildingGuide('forms')).toBe('# Forms');
    expect(calls).toEqual(['https://app.example/api/v1/mcp/guide/forms']);
  });

  it('throws the server message on a refusal', async () => {
    const api = makePepitaApi({
      apiBase: 'https://app.example',
      token: 't',
      fetchImpl: (async () => Response.json({ message: 'unknown guide topic: x' }, { status: 404 })) as typeof fetch
    });
    await expect(api.buildingGuide('x')).rejects.toMatchObject({ status: 404, message: 'unknown guide topic: x' });
  });
});

describe('paths the client refuses to send', () => {
  it.each(['/api/v1/sites/s/previews/..', '/api/v1/sites/../previews', '/api/v1/sites/s/previews/.', '/api/v1/sites//files', '/api/v1/sites/%2e%2e/x', '/api/v1/sites/s/previews/%2E'])(
    '%s',
    (path) => {
      expect(() => refuseDotSegments(path)).toThrow(/not a valid name or id/);
    }
  );

  it('lets ordinary names, dotted names and queries through', () => {
    expect(() => refuseDotSegments('/api/v1/sites/s/previews/v1.2')).not.toThrow();
    expect(() => refuseDotSegments('/api/v1/sites/s/served?path=../x')).not.toThrow();
    expect(() => refuseDotSegments('/api/v1/sites/s/files/a%2F..%2Fb')).not.toThrow();
  });

  it('sends nothing for a `..` name, and never follows a redirect', async () => {
    const inits: RequestInit[] = [];
    const fetchImpl = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      inits.push(init ?? {});
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const api = makePepitaApi({ apiBase: 'https://app.example', token: 't', fetchImpl });
    await expect(api.raw('/api/v1/sites/s/previews/..', { method: 'DELETE' })).rejects.toThrow();
    expect(inits).toEqual([]);
    await api.raw('/api/v1/sites/s/previews/p', { method: 'DELETE' });
    expect(inits[0].redirect).toBe('manual');
  });
});
