/**
 * The connector's half of the consent hand-off.
 *
 * Client registration is open, so a client's registered NAME is whatever its
 * registrant typed. Before sending a person to pepita's consent page, the worker
 * signs the client's name and `redirect_uri` together with the OAuth `state`.
 * pepita verifies that signature with the same shared secret and names the
 * client by where its token goes, refusing an unsigned or altered request.
 *
 * pepita holds the verifying half, so this format is a contract between the two:
 * the fixed vector in consent.test.ts is pinned on both sides.
 */

/** Query parameters the client and its signature ride in, worker → app. */
export const MCP_CONSENT_CLIENT_PARAM = 'client';
export const MCP_CONSENT_SIG_PARAM = 'client_sig';

export interface McpConsentClient {
  /** The name the client registered with. Self-declared: never proof of who it is. */
  name: string;
  /** The redirect URI of THIS authorization request. */
  redirectUri: string;
}

/** A registered name made safe to show and store: no control characters, one
 *  line, at most 60 characters. */
export function cleanClientName(name: string | undefined): string {
  // eslint-disable-next-line no-control-regex
  return (name ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlToString(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encodeMcpConsentClient(client: McpConsentClient): string {
  return b64url(new TextEncoder().encode(JSON.stringify({ name: client.name, redirectUri: client.redirectUri })));
}

async function hmac(secret: string, state: string, clientParam: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`mcp-consent.${state}.${clientParam}`));
  return new Uint8Array(sig);
}

export async function signMcpConsent(secret: string, state: string, clientParam: string): Promise<string> {
  return b64url(await hmac(secret, state, clientParam));
}

/** The client, if `sig` signs exactly this `state` and `clientParam`; else null.
 *  pepita runs the same check; it is here so the tests can close the loop. */
export async function verifyMcpConsent(
  secret: string,
  state: string,
  clientParam: string | null,
  sig: string | null
): Promise<McpConsentClient | null> {
  if (!secret || !state || !clientParam || !sig) return null;
  const expected = b64url(await hmac(secret, state, clientParam));
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    const parsed = JSON.parse(b64urlToString(clientParam)) as Partial<McpConsentClient>;
    if (typeof parsed.redirectUri !== 'string') return null;
    return { name: typeof parsed.name === 'string' ? parsed.name : '', redirectUri: parsed.redirectUri };
  } catch {
    return null;
  }
}
