/**
 * Requests that reach `/mcp` without a token: quiet about the normal ones, and
 * one line that says who sent them.
 *
 * ⛔ A MISSING TOKEN IS A HANDSHAKE STEP, NOT AN ERROR. The MCP authorization
 * spec has a client call `/mcp` bare first; the 401's `WWW-Authenticate`
 * header is how it learns where to sign in. The OAuth provider's default
 * `onError` `console.warn`s it like any other OAuth failure, which buries the
 * real warnings under handshake noise. So `onOAuthError` drops exactly that one
 * and keeps the rest, in the library's own format, so existing queries keep
 * matching.
 *
 * The warning names nobody, so who sends these (monitors, clients signing in,
 * crawlers) could only be guessed. `unauthenticatedLine` names them: method,
 * user agent, network, country.
 *
 * ⛔ NEVER THE IP, ANY OTHER HEADER, OR THE QUERY STRING. These lines leave
 * Cloudflare for Grafana. The network is enough to tell a monitor from a
 * crawler from a client; an IP adds a person, not an answer.
 */

/** The library's text for a request with no `Authorization: Bearer` header
 *  (0.8.1, `handleApiRequest`). A wrong token is "Invalid access token" and
 *  stays a warning. `unauthenticated.test.ts` runs the real provider, so an
 *  upgrade that rewords this fails there instead of bringing the noise back. */
export const MISSING_TOKEN_DESCRIPTION = 'Missing or invalid access token';

/** The provider's `apiHandlers` route. It matches by prefix, as the provider does. */
export const MCP_ROUTE = '/mcp';

/** Long enough for any real client's user agent; a header can be 8 KB. */
const MAX_FIELD = 200;

type OAuthErrorInfo = { status: number; code: string; description: string };

export function isMissingTokenChallenge(error: OAuthErrorInfo): boolean {
  return error.status === 401 && error.code === 'invalid_token' && error.description === MISSING_TOKEN_DESCRIPTION;
}

/** `OAuthProvider`'s `onError`: the default's warning, minus the handshake 401. */
export function onOAuthError(error: OAuthErrorInfo): void {
  if (isMissingTokenChallenge(error)) return;
  console.warn(`OAuth error response: ${error.status} ${error.code} - ${error.description}`);
}

function hasBearer(request: Request): boolean {
  return request.headers.get('Authorization')?.startsWith('Bearer ') ?? false;
}

/** One line, always: a quote or a newline from the caller can't fake a field
 *  or a second line. */
/** One log field: single-line, unquoted, capped. Shared with the /mcp request line. */
export function field(value: unknown): string {
  if (typeof value !== 'string' || value === '') return '-';
  return value.replace(/[\s"\\]+/g, ' ').trim().slice(0, MAX_FIELD);
}

/**
 * The line for an unauthenticated `/mcp` request, or null when the request
 * wasn't one: it carried a Bearer token (a wrong one is the warning's job),
 * it was for another path, or the provider didn't refuse it.
 */
export function unauthenticatedLine(request: Request, status: number): string | null {
  if (status !== 401 || hasBearer(request)) return null;
  const path = new URL(request.url).pathname;
  if (!path.startsWith(MCP_ROUTE)) return null;
  const cf = (request as { cf?: { asn?: unknown; asOrganization?: unknown; country?: unknown } }).cf;
  const asn = typeof cf?.asn === 'number' ? String(cf.asn) : '-';
  return (
    `mcp unauthenticated ${request.method} ${field(path)} ` +
    `ua="${field(request.headers.get('User-Agent'))}" asn=${asn} asOrg="${field(cf?.asOrganization)}" country=${field(cf?.country)}`
  );
}

type FetchHandler<E> = { fetch(request: Request, env: E, ctx: ExecutionContext): Promise<Response> };

/** The worker's export: the provider, plus the line for each refused bare request. */
export function withUnauthenticatedLog<E>(provider: FetchHandler<E>): FetchHandler<E> {
  return {
    async fetch(request, env, ctx) {
      const response = await provider.fetch(request, env, ctx);
      const line = unauthenticatedLine(request, response.status);
      if (line) console.log(line);
      return response;
    }
  };
}
