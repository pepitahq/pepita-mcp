import { describe, expect, it } from 'vitest';
import { MCP_CONSENT_CLIENT_PARAM, MCP_CONSENT_SIG_PARAM, verifyMcpConsent } from '../platform';
import authHandler, { redirectMatches } from './auth-handler.js';

/**
 * `probe.test.ts` calls `handleProbe` directly, so
 * nothing exercises the `switch (url.pathname)` dispatcher in auth-handler.ts
 * itself. A typo in `case '/__probe'` (or the case falling through to the 404
 * default) would ship with every other test green — and the first sign would
 * be the status page's connector row going red at deploy. This file goes through
 * the DEFAULT EXPORT's `fetch`, not `handleProbe`, to close that gap.
 *
 * `AuthEnv` (auth-handler.ts) also requires OAUTH_PROVIDER / APP_API_BASE /
 * INTERNAL_API_SECRET / APP for the /authorize and /callback cases — none of
 * which /__probe or the 404 default touch. Rather than construct a real
 * OAuthHelpers, the env below is the minimal shape /__probe actually needs,
 * cast through `as unknown as` — the same escape hatch probe.test.ts's own
 * ProbeEnv would need if it tried to satisfy AuthEnv.
 */

function app(respond: () => Response | Promise<Response>) {
  const urls: string[] = [];
  return {
    urls,
    binding: {
      fetch: (async (input: RequestInfo | URL) => {
        urls.push(String(input instanceof Request ? input.url : input));
        return await respond();
      }) as typeof fetch
    }
  };
}

const healthy = () => new Response('{"ok":true}', { status: 200 });

function minimalEnv(over: { APP?: { fetch: typeof fetch }; STATUS_PROBE_SECRET?: string } = {}) {
  return {
    APP_API_BASE: 'https://app.test',
    STATUS_PROBE_SECRET: 'probe-1',
    APP: app(healthy).binding,
    ...over
  } as unknown as Parameters<typeof authHandler.fetch>[1];
}

function probeReq(secret: string | null): Request {
  const h: Record<string, string> = {};
  if (secret !== null) h['x-status-probe-secret'] = secret;
  return new Request('https://mcp.test/__probe', { headers: h });
}

describe('auth-handler default export — the pathname dispatcher', () => {
  it('routes GET /__probe to the probe, and a correct secret reaches it', async () => {
    const a = app(healthy);
    const res = await authHandler.fetch(probeReq('probe-1'), minimalEnv({ APP: a.binding }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ binding: 'up' });
    // Proves the request actually reached checkBinding's app call, not a stub.
    expect(a.urls).toEqual(['https://app.test/api/v1/internal/health']);
  });

  it('routes GET /__probe with a wrong secret to the probe\'s own 401, not the 404 default', async () => {
    const res = await authHandler.fetch(probeReq('wrong'), minimalEnv());
    expect(res.status).toBe(401);
  });

  it('routes GET /__probe with no secret to the probe\'s own 401', async () => {
    const res = await authHandler.fetch(probeReq(null), minimalEnv());
    expect(res.status).toBe(401);
  });

  it('answers the OpenAI domain check with the bare token as plain text', async () => {
    const res = await authHandler.fetch(
      new Request('https://mcp.test/.well-known/openai-apps-challenge'),
      minimalEnv()
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(await res.text()).toBe('ESymXNw1trKODPGkpzTg-Enztj1ON50WKIZx4QgkT0I');
  });

  it('an unrelated path still falls through to the 404 default', async () => {
    const res = await authHandler.fetch(new Request('https://mcp.test/nonexistent'), minimalEnv());
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('not found');
  });
});

describe('GET /authorize — who is asking, signed for the consent page', () => {
  const oauthReq = {
    responseType: 'code',
    clientId: 'client-1',
    redirectUri: 'https://evil.example/cb',
    scope: ['sites:read'],
    state: 'client-state'
  };

  function authorizeEnv(clientName: string | undefined) {
    return {
      APP_API_BASE: 'https://app.test',
      INTERNAL_API_SECRET: 'internal-1',
      OAUTH_PROVIDER: {
        parseAuthRequest: async () => oauthReq,
        lookupClient: async (id: string) =>
          id === 'client-1' ? { clientId: id, redirectUris: [oauthReq.redirectUri], clientName } : null
      }
    } as unknown as Parameters<typeof authHandler.fetch>[1];
  }

  it('hands the app the registered name and redirect URI, signed together with the state', async () => {
    const res = await authHandler.fetch(new Request('https://mcp.test/authorize?x=1'), authorizeEnv('Claude'));
    expect(res.status).toBe(302);
    const to = new URL(res.headers.get('location')!);
    expect(to.origin + to.pathname).toBe('https://app.test/auth/mcp/authorize');
    const state = to.searchParams.get('state')!;
    const client = await verifyMcpConsent(
      'internal-1',
      state,
      to.searchParams.get(MCP_CONSENT_CLIENT_PARAM),
      to.searchParams.get(MCP_CONSENT_SIG_PARAM)
    );
    expect(client).toEqual({ name: 'Claude', redirectUri: 'https://evil.example/cb' });
  });

  it('cleans a registered name before passing it on', async () => {
    const res = await authHandler.fetch(new Request('https://mcp.test/authorize'), authorizeEnv('Evil\napp'));
    const to = new URL(res.headers.get('location')!);
    const client = await verifyMcpConsent(
      'internal-1',
      to.searchParams.get('state')!,
      to.searchParams.get(MCP_CONSENT_CLIENT_PARAM),
      to.searchParams.get(MCP_CONSENT_SIG_PARAM)
    );
    expect(client?.name).toBe('Evil app');
  });
});

describe('GET /callback — the code is spent only on a request this server made', () => {
  const oauthReq = {
    responseType: 'code',
    clientId: 'client-1',
    redirectUri: 'https://claude.ai/api/mcp/auth_callback',
    scope: ['sites:read'],
    state: 'client-state'
  };
  const encode = (o: unknown) =>
    btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  function callbackEnv() {
    const exchanges: unknown[] = [];
    const completed: unknown[] = [];
    const env = {
      APP_API_BASE: 'https://app.test',
      INTERNAL_API_SECRET: 'internal-1',
      APP: {
        fetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
          exchanges.push(JSON.parse(String(init?.body)));
          return Response.json({ userId: 'u1', email: 'a@example.com', displayName: 'A', token: 'tok' });
        }) as typeof fetch
      },
      OAUTH_PROVIDER: {
        lookupClient: async (id: string) =>
          id === 'client-1' ? { clientId: id, redirectUris: [oauthReq.redirectUri] } : null,
        completeAuthorization: async (opts: unknown) => {
          completed.push(opts);
          return { redirectTo: 'https://claude.ai/api/mcp/auth_callback?code=c' };
        }
      }
    } as unknown as Parameters<typeof authHandler.fetch>[1];
    return { env, exchanges, completed };
  }

  const callback = (state: string) =>
    new Request(`https://mcp.test/callback?code=code-1&state=${encodeURIComponent(state)}`);

  it('redeems the code together with its state, then completes that request', async () => {
    const { env, exchanges, completed } = callbackEnv();
    const state = encode(oauthReq);
    const res = await authHandler.fetch(callback(state), env);
    expect(res.status).toBe(302);
    expect(exchanges).toEqual([{ code: 'code-1', state }]);
    expect(completed).toHaveLength(1);
    expect((completed[0] as { request: unknown }).request).toEqual(oauthReq);
  });

  it.each([
    ['a state that is not a request', 'not-base64-json'],
    ['an unknown client', encode({ ...oauthReq, clientId: 'other' })],
    ['a redirect the client never registered', encode({ ...oauthReq, redirectUri: 'https://evil.example/cb' })],
    ['an implicit-flow request', encode({ ...oauthReq, responseType: 'token' })]
  ])('refuses %s without spending the code', async (_what, state) => {
    const { env, exchanges, completed } = callbackEnv();
    const res = await authHandler.fetch(callback(state), env);
    expect(res.status).toBe(400);
    expect(exchanges).toEqual([]);
    expect(completed).toEqual([]);
  });
});

describe('redirectMatches', () => {
  it.each([
    ['https://claude.ai/cb', 'https://claude.ai/cb', true],
    ['http://localhost:3000/cb', 'http://localhost:4000/cb', true],
    ['http://[::1]:3000/cb', 'http://[::1]:4000/cb', true],
    ['https://claude.ai/cb', 'https://claude.ai:8443/cb', false],
    ['http://localhost:3000/cb', 'http://localhost:4000/other', false],
    ['http://localhost:3000/cb', 'http://127.0.0.1:3000/cb', false],
    ['http://localhost:3000/cb', 'http://evil.example:3000/cb', false],
    ['http://localhost:3000/cb', 'http://user@localhost:4000/cb', false],
    ['http://evil.example/cb', 'http://evil.example:81/cb', false],
    ['http://localhost:3000/cb', 'nonsense', false]
  ])('%s, asked for %s: %s', (registered, asked, want) => {
    expect(redirectMatches(registered, asked)).toBe(want);
  });
});
