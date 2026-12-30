import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  failureLine,
  makeUpstreamReporter,
  pathOf,
  watchUpstream,
  type UpstreamFailure
} from './upstream-watch.js';

function collector() {
  const seen: UpstreamFailure[] = [];
  return { seen, report: (f: UpstreamFailure) => seen.push(f) };
}

/** A fetch stub that records what it was asked for and answers as told. */
function upstream(respond: () => Response | Promise<Response>) {
  const urls: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    urls.push(String(input instanceof Request ? input.url : input));
    return await respond();
  }) as typeof fetch;
  return { urls, fn };
}

describe('watchUpstream — what counts as a failure', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('a 200 reports nothing', async () => {
    const { seen, report } = collector();
    const wrapped = watchUpstream(upstream(() => new Response('{}', { status: 200 })).fn, report);
    await wrapped('https://app.test/api/v1/sites');
    expect(seen).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  // THE line that keeps the reports readable: a 404 is the app answering
  // correctly about a user's mistyped slug, not an outage.
  it('a 404 reports nothing', async () => {
    const { seen, report } = collector();
    const wrapped = watchUpstream(upstream(() => new Response('no', { status: 404 })).fn, report);
    await wrapped('https://app.test/api/v1/sites/typo');
    expect(seen).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('a 522 reports once, with the status and no thrown message', async () => {
    const { seen, report } = collector();
    const wrapped = watchUpstream(upstream(() => new Response('', { status: 522 })).fn, report);
    await wrapped('https://app.test/api/v1/sites', { method: 'GET' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({ method: 'GET', path: '/api/v1/sites', status: 522, error: null });
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it('a 500 reports too — the boundary is >= 500, not == 522', async () => {
    const { seen, report } = collector();
    const wrapped = watchUpstream(upstream(() => new Response('', { status: 500 })).fn, report);
    await wrapped('https://app.test/api/v1/sites');
    expect(seen).toHaveLength(1);
    expect(seen[0].status).toBe(500);
  });

  it('a thrown fetch reports the message and RE-THROWS', async () => {
    const { seen, report } = collector();
    const wrapped = watchUpstream(
      upstream(() => Promise.reject(new Error('connection lost'))).fn,
      report
    );
    await expect(wrapped('https://app.test/api/v1/sites', { method: 'POST' })).rejects.toThrow(
      'connection lost'
    );
    expect(seen).toEqual([
      { method: 'POST', path: '/api/v1/sites', status: null, error: 'connection lost' }
    ]);
  });

  it('passes the response through untouched', async () => {
    const { report } = collector();
    const wrapped = watchUpstream(upstream(() => new Response('body!', { status: 522 })).fn, report);
    const res = await wrapped('https://app.test/api/v1/sites');
    expect(res.status).toBe(522);
    expect(await res.text()).toBe('body!');
  });

  it('forwards the request unchanged to the inner fetch', async () => {
    const { report } = collector();
    const up = upstream(() => new Response('{}', { status: 200 }));
    const wrapped = watchUpstream(up.fn, report);
    await wrapped('https://app.test/api/v1/sites?x=1');
    expect(up.urls).toEqual(['https://app.test/api/v1/sites?x=1']);
  });
});

describe('pathOf — the query string never survives', () => {
  // Tokens ride in query strings. This is the reason the whole helper exists.
  it('strips the query from a string url', () => {
    expect(pathOf('https://app.test/api/v1/sites/acme/download?token=SECRET')).toBe(
      '/api/v1/sites/acme/download'
    );
  });

  it('strips the query from a Request', () => {
    expect(pathOf(new Request('https://app.test/api/x?token=SECRET'))).toBe('/api/x');
  });

  it('strips the query from a URL object', () => {
    expect(pathOf(new URL('https://app.test/api/x?token=SECRET'))).toBe('/api/x');
  });

  it('falls back to a cut-at-? for an unparseable input', () => {
    expect(pathOf('/api/x?token=SECRET')).toBe('/api/x');
  });
});

describe('failureLine — one line, no secrets', () => {
  it('names the status when a response came back', () => {
    expect(failureLine({ method: 'GET', path: '/api/v1/sites', status: 522, error: null })).toBe(
      '[mcp-upstream] GET /api/v1/sites -> status 522'
    );
  });

  it('names the thrown message when none did', () => {
    expect(
      failureLine({ method: 'POST', path: '/api/v1/sites', status: null, error: 'connection lost' })
    ).toBe('[mcp-upstream] POST /api/v1/sites -> threw connection lost');
  });
});

function recordingApp(respond: () => Response = () => new Response('{}', { status: 200 })) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const app = {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input instanceof Request ? input.url : input), init });
      return respond();
    }) as typeof fetch
  };
  return { calls, app };
}

describe('makeUpstreamReporter', () => {
  const failure: UpstreamFailure = {
    method: 'GET',
    path: '/api/v1/sites',
    status: 522,
    error: null
  };

  it('POSTs the failure to the app, authenticated, as kind mcp_upstream', async () => {
    const pending: Promise<unknown>[] = [];
    const { calls, app } = recordingApp();
    const report = makeUpstreamReporter({
      app,
      apiBase: 'https://app.test',
      secret: 'internal-1',
      waitUntil: (p) => pending.push(p)
    });
    report(failure);
    await Promise.all(pending);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://app.test/api/v1/internal/log-error');
    expect(calls[0].init?.method).toBe('POST');
    expect(new Headers(calls[0].init?.headers).get('x-internal-secret')).toBe('internal-1');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      kind: 'mcp_upstream',
      detail: '[mcp-upstream] GET /api/v1/sites -> status 522'
    });
  });

  it('sends nothing when the binding or the secret is absent', async () => {
    const { calls, app } = recordingApp();
    makeUpstreamReporter({ app, apiBase: 'https://app.test' })(failure); // no secret
    makeUpstreamReporter({ apiBase: 'https://app.test', secret: 's' })(failure); // no binding
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([]);
  });

  it('a failing report is swallowed — reporting must never break a tool call', async () => {
    const pending: Promise<unknown>[] = [];
    const { app } = recordingApp(() => {
      throw new Error('app is gone');
    });
    const report = makeUpstreamReporter({
      app,
      apiBase: 'https://app.test',
      secret: 'internal-1',
      waitUntil: (p) => pending.push(p)
    });
    report(failure);
    await expect(Promise.all(pending)).resolves.toBeDefined();
  });
});
