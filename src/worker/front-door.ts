/**
 * Which handler a request goes to: the OAuth provider, or, for a caller with no
 * account, the anonymous `/mcp` (sites built before sign-in, mcp/anonymous.ts).
 *
 * Only a request to `/mcp` itself, with no `Authorization` header at all, is
 * anonymous. A wrong or expired token still goes to the provider and gets its
 * 401, so a signed-in client signs in again as it does today.
 *
 * ⛔ BEHIND `ANONYMOUS_SITES = "on"`. While it is off, a bare request gets the
 * provider's 401 as before, and that 401 is how every client starts sign-in.
 * Turning it on changes the first thing every new client sees, so it goes on
 * only once each client has been checked by hand.
 */
import { MCP_ROUTE } from './unauthenticated.js';

type FetchHandler<E> = { fetch(request: Request, env: E, ctx: ExecutionContext): Promise<Response> };

/** The methods the anonymous handler answers. A preflight carries no token
 *  either, and the provider already answers it. */
const ANONYMOUS_METHODS = new Set(['POST', 'GET', 'DELETE']);

export function anonymousEnabled(env: unknown): boolean {
  return (env as { ANONYMOUS_SITES?: unknown } | null)?.ANONYMOUS_SITES === 'on';
}

export function isAnonymousRequest(request: Request): boolean {
  return (
    new URL(request.url).pathname === MCP_ROUTE &&
    ANONYMOUS_METHODS.has(request.method) &&
    !request.headers.has('Authorization')
  );
}

export function frontDoor<E>(provider: FetchHandler<E>, anonymous: FetchHandler<E>): FetchHandler<E> {
  return {
    fetch(request, env, ctx) {
      if (anonymousEnabled(env) && isAnonymousRequest(request)) return anonymous.fetch(request, env, ctx);
      return provider.fetch(request, env, ctx);
    }
  };
}
