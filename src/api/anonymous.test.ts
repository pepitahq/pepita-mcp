import { describe, expect, it } from 'vitest';
import { makePepitaApi } from './client';
import { anonymousPath, claimLink, SIGN_IN_REQUIRED, type AnonymousSeen } from './anonymous';

describe('anonymousPath', () => {
  it('sends a site call to the anonymous route, query and all', () => {
    expect(anonymousPath('GET', '/api/v1/sites/acme-1234/tree?branch=main')).toBe('/api/v1/anonymous/sites/acme-1234/tree?branch=main');
    expect(anonymousPath('POST', '/api/v1/sites/acme-1234/draft/write')).toBe('/api/v1/anonymous/sites/acme-1234/draft/write');
    expect(anonymousPath('PATCH', '/api/v1/sites/acme-1234')).toBe('/api/v1/anonymous/sites/acme-1234');
    expect(anonymousPath('POST', '/api/v1/sites/acme-1234/data/content/blog/r1/live')).toBe(
      '/api/v1/anonymous/sites/acme-1234/data/content/blog/r1/live'
    );
  });

  it('sends the guide and the create to their anonymous routes', () => {
    expect(anonymousPath('GET', '/api/v1/mcp/guide/forms')).toBe('/api/v1/anonymous/guide/forms');
    expect(anonymousPath('POST', '/api/v1/anonymous/sites')).toBe('/api/v1/anonymous/sites');
  });

  it('refuses everything that needs an account', () => {
    for (const [method, path] of [
      ['POST', '/api/v1/sites/acme-1234/publish'],
      ['DELETE', '/api/v1/sites/acme-1234/previews/draft'],
      ['PUT', '/api/v1/sites/acme-1234/collections/blog'],
      ['GET', '/api/v1/sites/acme-1234/data/form'],
      ['POST', '/api/v1/sites/acme-1234/data/content/blog/images'],
      ['GET', '/api/v1/sites/acme-1234/templates/email'],
      ['GET', '/api/v1/sites/acme-1234/assets'],
      ['POST', '/api/v1/sites/claim'],
      ['GET', '/api/v1/sites'],
      ['POST', '/api/v1/sites'],
      ['GET', '/api/v1/workspaces'],
      ['GET', '/api/v1/me/billing'],
      ['POST', '/api/v1/mcp/guide/forms']
    ]) {
      expect(anonymousPath(method, path), `${method} ${path}`).toBeNull();
    }
  });
});

describe('the anonymous client', () => {
  function client(seen: AnonymousSeen, answer: Response = Response.json({ files: [] })) {
    const calls: Request[] = [];
    const api = makePepitaApi({
      apiBase: 'https://app.test',
      token: 'tok-should-never-go',
      anonymous: { secret: 'S', ip: '203.0.113.9', key: 'K'.repeat(43), seen },
      fetchImpl: (async (input: string, init: RequestInit) => {
        calls.push(new Request(input, init));
        return answer.clone();
      }) as typeof fetch
    });
    return { api, calls };
  }

  it('sends the secret, the IP and the key, never a token, and the key never in the URL', async () => {
    const { api, calls } = client({});
    await api.getTree('acme-1234');
    const [req] = calls;
    expect(req.url).toBe('https://app.test/api/v1/anonymous/sites/acme-1234/tree');
    expect(req.headers.get('X-Internal-Secret')).toBe('S');
    expect(req.headers.get('X-Pepita-Client-IP')).toBe('203.0.113.9');
    expect(req.headers.get('X-Pepita-Anonymous-Key')).toBe('K'.repeat(43));
    expect(req.headers.get('authorization')).toBeNull();
    expect(req.url).not.toContain('KKKK');
  });

  it('notes when the site expires, from the answer', async () => {
    const seen: AnonymousSeen = {};
    const answer = Response.json({ files: [] }, { headers: { 'X-Pepita-Anonymous-Expires': '1767225600' } });
    await client(seen, answer).api.getTree('acme-1234');
    expect(seen.expiresAt).toBe(1767225600);
  });

  it('notes the code of a refusal, and keeps the message', async () => {
    const seen: AnonymousSeen = {};
    const answer = Response.json({ code: 'claimed', message: 'This site has been claimed.' }, { status: 410 });
    await expect(client(seen, answer).api.getTree('acme-1234')).rejects.toThrow('This site has been claimed.');
    expect(seen.code).toBe('claimed');
  });

  it('refuses a call that needs an account without sending it', async () => {
    const seen: AnonymousSeen = {};
    const { api, calls } = client(seen);
    await expect(api.publish('acme-1234')).rejects.toMatchObject({ status: 401, code: SIGN_IN_REQUIRED });
    expect(calls).toHaveLength(0);
    expect(seen.code).toBe(SIGN_IN_REQUIRED);
  });

  it('creates with the name only', async () => {
    const { api, calls } = client({}, Response.json({ slug: 'acme-1234' }));
    await api.createAnonymousSite('Acme');
    expect(calls[0].url).toBe('https://app.test/api/v1/anonymous/sites');
    expect(await calls[0].json()).toEqual({ name: 'Acme' });
  });
});

describe('claimSite', () => {
  it('posts the key and the workspace, signed in', async () => {
    const calls: Request[] = [];
    const api = makePepitaApi({
      apiBase: 'https://app.test',
      token: 'tok',
      fetchImpl: (async (input: string, init: RequestInit) => {
        calls.push(new Request(input, init));
        return Response.json({ slug: 'acme-1234' });
      }) as typeof fetch
    });
    await api.claimSite('KEY', 'ws1');
    expect(calls[0].url).toBe('https://app.test/api/v1/sites/claim');
    expect(calls[0].headers.get('authorization')).toBe('Bearer tok');
    expect(await calls[0].json()).toEqual({ siteKey: 'KEY', workspaceId: 'ws1' });
  });
});

describe('claimLink', () => {
  it('is the claim page on the app', () => {
    expect(claimLink('https://app.pepita.dev/', 'abc')).toBe('https://app.pepita.dev/claim/abc');
  });
});
