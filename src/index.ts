import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { statelessMcp } from './worker/stateless-mcp.js';
import authHandler from './worker/auth-handler.js';
import { onOAuthError, withUnauthenticatedLog } from './worker/unauthenticated.js';
import { frontDoor } from './worker/front-door.js';

/**
 * pepita remote MCP server (mcp.pepita.dev).
 *
 * @cloudflare/workers-oauth-provider IS the OAuth 2.1 Authorization + Resource
 * Server: it implements discovery metadata, dynamic client registration
 * (/register), the token endpoint (/token), PKCE, encrypted token storage in
 * OAUTH_KV, and grant revocation — so we don't hand-roll security-critical
 * crypto. We supply:
 *   - apiHandlers: the authenticated /mcp endpoint (the tool surface)
 *   - defaultHandler: the login/consent flow (delegates identity to app.pepita.dev)
 *
 * The provider injects `env.OAUTH_PROVIDER` (OAuthHelpers) into handlers and
 * passes the grant `props` to the API handler as `ctx.props`.
 *
 * THIS WORKER HAS NO DURABLE OBJECT. It once ran the MCP server as an
 * `McpAgent` Durable Object from the Cloudflare `agents` package, because that
 * is how the framework packages it. It held no state of ours (a pepita tool
 * call authenticates from the request itself), and it cost the one thing that
 * mattered: a Durable Object runs the code it woke with until eviction, so a
 * deploy could not reach a live MCP session. Do not reintroduce one without a
 * named per-session need: a subscription, a server→client request, a
 * long-running task. There is none today.
 */
// A request with no token at all can be a person with no account yet, building
// one site before sign-in (worker/front-door.ts). Everything else is the provider's.
export default frontDoor(withUnauthenticatedLog(new OAuthProvider({
  apiHandlers: {
    // Stateless: a fresh server per request (worker/stateless-mcp.ts).
    '/mcp': statelessMcp()
  },
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/token',
  clientRegistrationEndpoint: '/register',
  defaultHandler: authHandler,
  scopesSupported: ['sites:read', 'sites:write'],
  // ⛔ The audience every sign-in is bound to, compared exactly. Stored sign-ins
  // carry this value, so changing it signs everyone out.
  resourceMetadata: { resource: 'https://mcp.pepita.dev/mcp' },
  // The bare-request 401 is a handshake step, not a warning (unauthenticated.ts).
  onError: onOAuthError
})), statelessMcp({ anonymous: true }));
