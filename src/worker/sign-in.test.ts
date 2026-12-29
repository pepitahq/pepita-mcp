import { describe, expect, it } from 'vitest';
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import authHandler from './auth-handler';

/** A whole sign-in through the real OAuth provider and the real handler, over an
 *  in-memory KV. Only pepita's app is faked. */
const ORIGIN = 'https://mcp.pepita.dev';
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const VERIFIER = 'v'.repeat(50);

function memoryKv() {
  const m = new Map<string, { value: string; metadata: unknown }>();
  const read = (k: string, o?: string | { type?: string }) => {
    const e = m.get(k);
    if (!e) return null;
    return (typeof o === 'string' ? o : o?.type) === 'json' ? JSON.parse(e.value) : e.value;
  };
  return {
    get: async (k: string, o?: string | { type?: string }) => read(k, o),
    getWithMetadata: async (k: string, o?: string | { type?: string }) => ({
      value: read(k, o),
      metadata: m.get(k)?.metadata ?? null
    }),
    put: async (k: string, value: string, o?: { metadata?: unknown }) => void m.set(k, { value, metadata: o?.metadata }),
    delete: async (k: string) => void m.delete(k),
    list: async (o: { prefix?: string } = {}) => ({
      keys: [...m].filter(([k]) => k.startsWith(o.prefix ?? '')).map(([name, e]) => ({ name, metadata: e.metadata })),
      list_complete: true
    })
  };
}

function setup() {
  const provider = new OAuthProvider({
    apiHandlers: { '/mcp': { fetch: async (_r: Request, _e: unknown, c: unknown) => Response.json((c as { props: unknown }).props) } },
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/token',
    clientRegistrationEndpoint: '/register',
    defaultHandler: authHandler as never,
    scopesSupported: ['sites:read', 'sites:write'],
    resourceMetadata: { resource: `${ORIGIN}/mcp` }
  });
  const env = {
    OAUTH_KV: memoryKv(),
    APP_API_BASE: 'https://app.test',
    INTERNAL_API_SECRET: 'internal-1',
    APP: {
      fetch: async () => Response.json({ userId: 'u1', email: 'a@example.com', displayName: 'A', token: 'pepita-token' })
    }
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  return (path: string, init?: RequestInit) => provider.fetch(new Request(ORIGIN + path, init), env as never, ctx);
}

async function challenge(): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(VERIFIER)));
  return btoa(String.fromCharCode(...hash)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Registers with one redirect URI, signs in with another, and returns the callback's answer. */
async function signIn(registered: string, used: string) {
  const send = setup();
  const reg = await send('/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Test', redirect_uris: [registered], token_endpoint_auth_method: 'none' })
  });
  const { client_id } = (await reg.json()) as { client_id: string };
  const q = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: used,
    scope: 'sites:read sites:write',
    state: 'client-state',
    code_challenge: await challenge(),
    code_challenge_method: 'S256',
    resource: `${ORIGIN}/mcp`
  });
  const toApp = await send(`/authorize?${q}`);
  const state = new URL(toApp.headers.get('location')!).searchParams.get('state')!;
  return { send, client_id, callback: await send(`/callback?code=c&state=${encodeURIComponent(state)}`) };
}

describe('a sign-in from start to finish', () => {
  it.each([
    ['claude.ai', CLAUDE, CLAUDE],
    ['an app on this computer', 'http://localhost:3000/callback', 'http://localhost:3000/callback'],
    // It listens on whichever port is free, so the port can differ from the registered one (RFC 8252 §7.3).
    ['an app on this computer, on another port', 'http://localhost:3000/callback', 'http://localhost:4000/callback'],
    ['the same by address', 'http://127.0.0.1:3000/callback', 'http://127.0.0.1:4000/callback']
  ])('gives %s a token that reaches /mcp', async (_who, registered, used) => {
    const { send, client_id, callback } = await signIn(registered, used);
    expect(callback.status).toBe(302);
    const back = new URL(callback.headers.get('location')!);
    expect(back.origin).toBe(new URL(used).origin);
    expect(back.searchParams.get('state')).toBe('client-state');

    const token = await send('/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: back.searchParams.get('code')!,
        client_id,
        redirect_uri: used,
        code_verifier: VERIFIER
      }).toString()
    });
    const { access_token } = (await token.json()) as { access_token: string };
    const res = await send('/mcp', { method: 'POST', headers: { authorization: `Bearer ${access_token}` } });
    expect(await res.json()).toMatchObject({ pepitaToken: 'pepita-token' });
  });
});

describe('a sign-in request that is wrong', () => {
  it('answers 400 when the client is unknown, and sends nobody anywhere', async () => {
    const res = await setup()('/authorize?response_type=code&client_id=nope&redirect_uri=https://evil.example/cb');
    expect(res.status).toBe(400);
    expect(res.headers.get('location')).toBeNull();
  });

  it('accepts only S256 PKCE, and tells the client so', async () => {
    const send = setup();
    const reg = await send('/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Test', redirect_uris: [CLAUDE], token_endpoint_auth_method: 'none' })
    });
    const { client_id } = (await reg.json()) as { client_id: string };
    const q = new URLSearchParams({
      response_type: 'code', client_id, redirect_uri: CLAUDE, state: 's',
      code_challenge: VERIFIER, code_challenge_method: 'plain'
    });
    const res = await send(`/authorize?${q}`);
    expect(res.status).toBe(302);
    const back = new URL(res.headers.get('location')!);
    expect(back.origin + back.pathname).toBe(CLAUDE);
    expect(back.searchParams.get('error')).toBe('invalid_request');
  });
});
