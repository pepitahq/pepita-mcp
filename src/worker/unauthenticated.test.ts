import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { onOAuthError, unauthenticatedLine, withUnauthenticatedLog } from './unauthenticated.js';

/** The real provider, wired as index.ts wires it, so the library's actual
 *  missing-token text is what these tests match against. */
function worker() {
  return withUnauthenticatedLog(
    new OAuthProvider({
      apiHandlers: { '/mcp': { fetch: async () => new Response('tools') } },
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/token',
      clientRegistrationEndpoint: '/register',
      defaultHandler: { fetch: async () => new Response('default') },
      resourceMetadata: { resource: 'https://mcp.test/mcp' },
      onError: onOAuthError
    })
  );
}

// No grant exists, so any token lookup misses.
const env = { OAUTH_KV: { get: async () => null, put: async () => {}, delete: async () => {}, list: async () => ({ keys: [] }) } };
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

function req(path: string, init: RequestInit = {}, cf?: Record<string, unknown>): Request {
  const r = new Request(`https://mcp.test${path}`, init);
  if (cf) Object.defineProperty(r, 'cf', { value: cf });
  return r;
}

let warn: ReturnType<typeof vi.spyOn>;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('the unauthenticated /mcp request', () => {
  it('answers 401 with no warning and one line naming the caller', async () => {
    const res = await worker().fetch(
      req('/mcp', { method: 'POST', headers: { 'User-Agent': 'claude-user/1.0' } }, {
        asn: 16509,
        asOrganization: 'Amazon.com, Inc.',
        country: 'IE'
      }),
      env,
      ctx
    );
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toContain('resource_metadata');
    expect(warn).not.toHaveBeenCalled();
    expect(log.mock.calls).toEqual([
      ['mcp unauthenticated POST /mcp ua="claude-user/1.0" asn=16509 asOrg="Amazon.com, Inc." country=IE']
    ]);
  });

  it('a wrong token still warns, and is not an unauthenticated line', async () => {
    const res = await worker().fetch(req('/mcp', { headers: { Authorization: 'Bearer u:g:nope' } }), env, ctx);
    expect(res.status).toBe(401);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/^OAuth error response: 401 invalid_token - /);
    expect(log).not.toHaveBeenCalled();
  });

  it('a request outside /mcp writes nothing', async () => {
    await worker().fetch(req('/authorize'), env, ctx);
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('onOAuthError', () => {
  it('keeps every other OAuth error a warning, in the library format', () => {
    onOAuthError({ status: 400, code: 'invalid_grant', description: 'Grant not found' });
    expect(warn).toHaveBeenCalledWith('OAuth error response: 400 invalid_grant - Grant not found');
  });
});

describe('unauthenticatedLine', () => {
  it('is null for anything the provider did not refuse', () => {
    expect(unauthenticatedLine(req('/mcp'), 200)).toBeNull();
  });

  it('is null when a Bearer token was sent', () => {
    expect(unauthenticatedLine(req('/mcp', { headers: { Authorization: 'Bearer x' } }), 401)).toBeNull();
  });

  it('counts a non-Bearer Authorization as no token, as the provider does', () => {
    expect(unauthenticatedLine(req('/mcp', { headers: { Authorization: 'Basic eDp5' } }), 401)).toMatch(
      /^mcp unauthenticated GET \/mcp /
    );
  });

  it('marks absent fields and never spells the query string', () => {
    expect(unauthenticatedLine(req('/mcp?token=secret'), 401)).toBe(
      'mcp unauthenticated GET /mcp ua="-" asn=- asOrg="-" country=-'
    );
  });

  it('a hostile user agent stays inside its own quoted field, on one line', () => {
    const line = unauthenticatedLine(req('/mcp', { headers: { 'User-Agent': `x" asn=1 \\ ${'a'.repeat(500)}` } }), 401)!;
    expect(line).not.toContain('\n');
    expect(line.match(/"/g)).toHaveLength(4);
    expect(line).toMatch(/ua="x asn=1 a+" asn=- /);
    expect(line.length).toBeLessThan(400);
  });
});
