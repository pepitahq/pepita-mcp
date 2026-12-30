/**
 * GET /__probe — the status page's deep check of this worker.
 *
 * THE DEEP TWIN OF `/health` in auth-handler.ts. That one answers a constant
 * string: it proves the worker is running and nothing else. This one proves
 * the whole chain — route → worker → APP binding → app → answer — because a
 * shallow check cannot see a broken binding at all: an unauthenticated GET to
 * /mcp returns 401 from the OAuth provider, which any sane prober reads as a
 * healthy auth wall, so the status page would stay GREEN while every tool fails.
 *
 * Secret: STATUS_PROBE_SECRET, a secret dedicated to the status page so it
 * never needs INTERNAL_API_SECRET. ONE capability — the status page may ask for
 * health — verified at two endpoints (here and the app's /api/v1/internal/health).
 * 401 on refusal, matching /api/v1/internal/health (the INTERNAL_API_SECRET routes
 * answer 403; the family decides).
 *
 * THE COST, accepted deliberately: each status check runs the app's health
 * check twice, once directly from the status page and once through here. A
 * cheaper dedicated endpoint would be a second app route to keep authenticated
 * and correct, which is a worse trade.
 */

export interface ProbeEnv {
  APP_API_BASE: string;
  /** The `APP` service binding. Its ABSENCE is itself a `down`: without it
   *  every tool call fails. */
  APP?: { fetch: typeof fetch };
  STATUS_PROBE_SECRET?: string;
}

// INVARIANT: this must stay SHORTER than the status page's own timeout for
// the same call — otherwise the status page gives up on us before
// we can answer, and a healthy chain reports `down`. If this number moves,
// check the status page's timeout too.
const TIMEOUT_MS = 10_000;

/** Constant-time compare (both sides hashed first, so length leaks nothing).
 *  An unset `expected` must never match, or a worker deployed without the
 *  secret authenticates every caller that also sends nothing. */
async function secretMatches(provided: string | null, expected: string | undefined) {
  if (!expected || provided == null) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(provided)),
    crypto.subtle.digest('SHA-256', enc.encode(expected))
  ]);
  const av = new Uint8Array(a);
  const bv = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < av.length; i++) diff |= av[i] ^ bv[i];
  return diff === 0;
}

export async function handleProbe(request: Request, env: ProbeEnv): Promise<Response> {
  if (!(await secretMatches(request.headers.get('x-status-probe-secret'), env.STATUS_PROBE_SECRET))) {
    return new Response('unauthorized', { status: 401 });
  }
  return new Response(JSON.stringify({ binding: await checkBinding(env) }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });
}

async function checkBinding(env: ProbeEnv): Promise<'up' | 'down'> {
  if (!env.APP || !env.STATUS_PROBE_SECRET) return 'down';
  try {
    const res = await env.APP.fetch(`${env.APP_API_BASE}/api/v1/internal/health`, {
      headers: { 'x-status-probe-secret': env.STATUS_PROBE_SECRET },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    // Read to the end, never judged: left unread, the connection closes while
    // the app may still be writing, and it logs an uncaught "Network
    // connection lost."
    await res.arrayBuffer().catch(() => {});
    return res.ok ? 'up' : 'down';
  } catch {
    return 'down';
  }
}
