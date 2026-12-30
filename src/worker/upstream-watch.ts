/**
 * The upstream watch — the ONE seam every MCP tool's outbound call passes
 * through (the client's `fetchImpl` in stateless-mcp.ts).
 *
 * Why here and not at the tool layer: at the tool layer a user's mistake (a
 * form name that does not exist, a slug they mistyped) produces the SAME
 * `isError` tool result as a dead upstream, because `registerTools` catches
 * every throw into `fail(...)`. This wrapper sees the TRANSPORT instead, so it
 * can tell "the app answered 404" from "the app did not answer".
 *
 * Without that distinction an upstream outage is invisible: every outbound
 * subrequest fails (a 522, say), the tool wraps it into a well-formed `isError`
 * result, the worker returns 200, and `wrangler tail` — which records the fate
 * of the INBOUND request — says `ok` on every entry. Flawless on the outside,
 * every call dead on the inside.
 *
 * Three layers watch for it: (1) the `console.error` tail line here, (2) the
 * report to the app below, (3) the status page's `/__probe` (probe.ts).
 *
 * WHAT COUNTS AS A FAILURE: the fetch threw, or the status is >= 500. A 4xx is
 * the app answering correctly about a bad request and is NOT reported —
 * otherwise every mistyped slug becomes an alert and the alerts stop being
 * read.
 */

export interface UpstreamFailure {
  method: string;
  /** Pathname ONLY. Never the query string — tokens ride there. */
  path: string;
  /** The status, or null when no response was produced. */
  status: number | null;
  /** The thrown message, or null when a response came back. */
  error: string | null;
}

export type UpstreamReporter = (failure: UpstreamFailure) => void;

/** Pathname only, by construction. The fallback exists for a relative or
 *  otherwise unparseable input — it must still not carry a query string. */
export function pathOf(input: RequestInfo | URL): string {
  const raw =
    typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
  try {
    return new URL(raw).pathname;
  } catch {
    return raw.split('?')[0];
  }
}

/** The tail line AND the reported detail — one sentence, written once so the
 *  two layers cannot describe the same failure differently. */
export function failureLine(f: UpstreamFailure): string {
  const what = f.status !== null ? `status ${f.status}` : `threw ${f.error}`;
  return `[mcp-upstream] ${f.method} ${f.path} -> ${what}`;
}

/**
 * Wrap a fetch so transport failures become visible. TRANSPARENT by contract:
 * the response is returned untouched and a throw is re-thrown, so tool
 * behaviour does not change by one byte — the outcome merely stops being
 * silent.
 *
 * `console.error` happens HERE rather than in the reporter, deliberately: the
 * tail needs nothing but the worker running, so it is the one layer that still
 * speaks when everything downstream is dead.
 */
export function watchUpstream(inner: typeof fetch, report: UpstreamReporter): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const path = pathOf(input);
    let res: Response;
    try {
      res = await inner(input as RequestInfo, init);
    } catch (err) {
      const failure: UpstreamFailure = {
        method,
        path,
        status: null,
        error: (err as Error)?.message ?? String(err)
      };
      console.error(failureLine(failure));
      report(failure);
      throw err;
    }
    if (res.status >= 500) {
      const failure: UpstreamFailure = { method, path, status: res.status, error: null };
      console.error(failureLine(failure));
      report(failure);
    }
    return res;
  }) as typeof fetch;
}

export interface ReporterDeps {
  /** The `APP` service binding. Absent in unit tests that never dispatch. */
  app?: { fetch: typeof fetch };
  apiBase: string;
  /** INTERNAL_API_SECRET — already held for the OAuth code exchange. */
  secret?: string;
  /** `ctx.waitUntil`, so the report outlives the response. Absent in tests. */
  waitUntil?: (p: Promise<unknown>) => void;
}

/**
 * Layer 2: a fire-and-forget POST to the app's /api/v1/internal/log-error.
 *
 * IT USES THE RAW `app.fetch`, NEVER `watchUpstream`'d — a wrapped reporter
 * would report its own failed report, forever. This is the one outbound call
 * in the worker that is deliberately unwatched, and the tail (layer 1) has
 * already spoken by the time we get here.
 *
 * Every failure is swallowed: nothing about observing a broken call may break
 * the call further. Missing binding or missing secret = silently no report,
 * which is the correct behaviour in the unit tests and a misconfiguration in
 * production — one the tail still shows.
 */
export function makeUpstreamReporter(deps: ReporterDeps): UpstreamReporter {
  return (failure) => {
    // The whole body is wrapped, not just the fetch's rejection — the
    // `.catch()` below covers the realistic shape (a Cloudflare `Fetcher`'s
    // `fetch` always returns a promise, never throws synchronously), and this
    // try/catch covers the unrealistic one: a literal synchronous throw from
    // `deps.app.fetch(...)`. Either way the invariant above is absolute — a
    // report must never become the reason a tool call fails — and the guard
    // is free. Not purely theoretical either: on the hang path (see the module
    // header) a report can run after the invocation that started it has
    // already ended, where a fresh subrequest can throw for real.
    try {
      if (!deps.app || !deps.secret) return;
      const sent = deps.app
        .fetch(`${deps.apiBase}/api/v1/internal/log-error`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'X-Internal-Secret': deps.secret
          },
          body: JSON.stringify({ kind: 'mcp_upstream', detail: failureLine(failure) })
        })
        .then(() => undefined)
        .catch(() => undefined);
      deps.waitUntil?.(sent);
    } catch {
      // Swallowed on purpose — see above.
    }
  };
}
