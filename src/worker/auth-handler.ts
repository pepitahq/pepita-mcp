import { AuthorizationError, type OAuthHelpers, type AuthRequest } from '@cloudflare/workers-oauth-provider';
import {
  MCP_CONSENT_CLIENT_PARAM,
  MCP_CONSENT_SIG_PARAM,
  cleanClientName,
  encodeMcpConsentClient,
  signMcpConsent
} from '../platform';
import { handleProbe } from './probe.js';

/**
 * OAuth `defaultHandler` — the non-API (login/consent) side of the MCP OAuth AS.
 *
 * The wrinkle: pepita's session cookie is scoped to app.pepita.dev, so this
 * worker (mcp.pepita.dev) can't read it. So identity is DELEGATED to the app,
 * which owns Google login + the token store:
 *
 *   Claude → GET /authorize (here)
 *     → parse the OAuth request, encode it into `state`
 *     → redirect the user to app.pepita.dev/auth/mcp/authorize (session-gated;
 *       signs the user in with Google if needed, shows the pepita consent screen)
 *   app → on approve, mints a pepita token (kind='mcp'), stashes a one-time code
 *     → redirect back to mcp.pepita.dev/callback?code&state
 *   Claude/browser → GET /callback (here)
 *     → exchange the code with the app (server-to-server, INTERNAL_API_SECRET)
 *       for { userId, email, displayName, token }
 *     → completeAuthorization({ request, userId, scope, props }) and redirect
 *
 * completeAuthorization stores the grant; CF issues Claude its own access token.
 * Tools later read `props.pepitaToken` to call the app API.
 */

interface AuthEnv {
  OAUTH_PROVIDER: OAuthHelpers;
  APP_API_BASE: string;
  INTERNAL_API_SECRET: string;
  // Service binding → pepita-app. We call the code-exchange endpoint through this
  // instead of fetch()ing app.pepita.dev directly: once this worker runs on
  // mcp.pepita.dev (same zone as the app), a public-hostname subrequest bypasses
  // the app's Worker Route and hits its 100:: origin → 522. The binding dispatches
  // straight to the app worker (also keeps the secret exchange off the internet).
  APP: Fetcher;
  // The status page's dedicated probe secret — for /__probe only, which asks
  // the app for health over the APP binding. See probe.ts.
  STATUS_PROBE_SECRET?: string;
}

const SCOPES = ['sites:read', 'sites:write'];

/** Proves to OpenAI's plugin directory that we control this hostname. Public by
 *  design, not a secret. The directory expects the exact token and nothing else. */
const OPENAI_APPS_CHALLENGE = 'ESymXNw1trKODPGkpzTg-Enztj1ON50WKIZx4QgkT0I';

function b64urlEncode(s: string): string {
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(s: string): string {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
}

export default {
  async fetch(request: Request, env: AuthEnv): Promise<Response> {
    const url = new URL(request.url);
    switch (url.pathname) {
      case '/authorize':
        return handleAuthorize(request, env, url);
      case '/callback':
        return handleCallback(request, env, url);
      case '/':
      case '/health':
        // BARE LIVENESS: this proves the worker is running and NOTHING else —
        // in particular it says nothing about the APP service binding, without
        // which every tool fails while this still reads green. `/__probe`
        // below is its deep twin; the status page uses that.
        return new Response('pepita MCP server', { status: 200 });
      case '/__probe':
        // The deep twin of /health: exercises route → worker → APP binding →
        // app → answer, gated by STATUS_PROBE_SECRET.
        return handleProbe(request, env);
      case '/.well-known/openai-apps-challenge':
        return new Response(OPENAI_APPS_CHALLENGE, {
          status: 200,
          headers: { 'content-type': 'text/plain; charset=utf-8' }
        });
      default:
        return new Response('not found', { status: 404 });
    }
  }
};

async function handleAuthorize(request: Request, env: AuthEnv, url: URL): Promise<Response> {
  let oauthReq: AuthRequest;
  try {
    oauthReq = await env.OAUTH_PROVIDER.parseAuthRequest(request);
  } catch (e) {
    if (!(e instanceof AuthorizationError)) throw e;
    // The client hears about it only when its redirect URI was verified.
    if (e.redirectTo) return Response.redirect(e.redirectTo, 302);
    return new Response('invalid authorization request', { status: 400 });
  }
  // Round-trip the whole request object through the app via `state`.
  const state = b64urlEncode(JSON.stringify(oauthReq));
  // Tell the consent page who is asking and where the token will go, signed
  // with the state so the app can trust both (src/platform/consent.ts).
  const client = await env.OAUTH_PROVIDER.lookupClient(oauthReq.clientId);
  const clientParam = encodeMcpConsentClient({
    name: cleanClientName(client?.clientName),
    redirectUri: oauthReq.redirectUri
  });
  const appAuthorize = new URL(`${env.APP_API_BASE}/auth/mcp/authorize`);
  appAuthorize.searchParams.set('redirect_uri', `${url.origin}/callback`);
  appAuthorize.searchParams.set('state', state);
  appAuthorize.searchParams.set(MCP_CONSENT_CLIENT_PARAM, clientParam);
  appAuthorize.searchParams.set(
    MCP_CONSENT_SIG_PARAM,
    await signMcpConsent(env.INTERNAL_API_SECRET, state, clientParam)
  );
  return Response.redirect(appAuthorize.toString(), 302);
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Whether a request may return to `asked`, given what its client registered.
 *  Exact, except the port on this computer: an app there listens on whichever
 *  port is free (RFC 8252 §7.3), and the OAuth provider allows the same. */
export function redirectMatches(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  try {
    const [a, b] = [new URL(registered), new URL(asked)];
    if (a.protocol !== 'http:' || !LOOPBACK.has(a.hostname)) return false;
    a.port = b.port = '';
    return a.href === b.href;
  } catch {
    return false;
  }
}

/** The OAuth request that `state` carries, when it parses and names a client this
 *  server registered; null otherwise. */
async function requestFromState(env: AuthEnv, state: string): Promise<AuthRequest | null> {
  let oauthReq: AuthRequest;
  try {
    oauthReq = JSON.parse(b64urlDecode(state)) as AuthRequest;
  } catch {
    return null;
  }
  if (oauthReq?.responseType !== 'code' || typeof oauthReq.clientId !== 'string') return null;
  const client = await env.OAUTH_PROVIDER.lookupClient(oauthReq.clientId);
  return client?.redirectUris.some((r) => redirectMatches(r, oauthReq.redirectUri)) ? oauthReq : null;
}

async function handleCallback(request: Request, env: AuthEnv, url: URL): Promise<Response> {
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) return new Response('missing code or state', { status: 400 });

  // Check the request before spending the code: a refused one would otherwise
  // leave a token minted for nobody.
  const oauthReq = await requestFromState(env, state);
  if (!oauthReq) return new Response('invalid state', { status: 400 });

  // Redeem the one-time code with the app for identity + a pepita token. The
  // state goes with it: the app made the code for one sign-in and refuses it
  // under any other. Via the service binding (not a public fetch), see AuthEnv.APP.
  const res = await env.APP.fetch(`${env.APP_API_BASE}/auth/mcp/exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Internal-Secret': env.INTERNAL_API_SECRET },
    body: JSON.stringify({ code, state })
  });
  if (!res.ok) return new Response(`exchange failed: ${res.status}`, { status: 502 });
  const grant = (await res.json()) as {
    userId: string;
    email: string;
    displayName: string;
    token: string;
  };

  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
    request: oauthReq,
    userId: grant.userId,
    scope: oauthReq.scope?.length ? oauthReq.scope : SCOPES,
    metadata: { via: 'pepita' },
    props: {
      userId: grant.userId,
      email: grant.email,
      displayName: grant.displayName,
      pepitaToken: grant.token
    }
  });
  return Response.redirect(redirectTo, 302);
}
