import { describe, expect, it } from 'vitest';
import { handleProbe, type ProbeEnv } from './probe.js';

function app(respond: () => Response | Promise<Response>) {
  const urls: string[] = [];
  const headers: Array<Headers> = [];
  return {
    urls,
    headers,
    binding: {
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        urls.push(String(input instanceof Request ? input.url : input));
        headers.push(new Headers(init?.headers));
        return await respond();
      }) as typeof fetch
    }
  };
}

function req(secret: string | null): Request {
  const h: Record<string, string> = {};
  if (secret !== null) h['x-status-probe-secret'] = secret;
  return new Request('https://mcp.test/__probe', { headers: h });
}

const healthy = () => new Response('{"ok":true}', { status: 200 });

function env(over: Partial<ProbeEnv> = {}): ProbeEnv {
  return {
    APP_API_BASE: 'https://app.test',
    STATUS_PROBE_SECRET: 'probe-1',
    APP: app(healthy).binding,
    ...over
  };
}

describe('GET /__probe', () => {
  // 401, not 403: this endpoint's secret family is STATUS_PROBE_SECRET, whose
  // only other member — the app's /api/v1/internal/health — answers 401.
  it('refuses a wrong secret', async () => {
    const res = await handleProbe(req('wrong'), env());
    expect(res.status).toBe(401);
  });

  it('refuses an absent secret', async () => {
    const res = await handleProbe(req(null), env());
    expect(res.status).toBe(401);
  });

  it('refuses when the secret is UNSET on this worker (fail closed)', async () => {
    const res = await handleProbe(req(''), env({ STATUS_PROBE_SECRET: undefined }));
    expect(res.status).toBe(401);
  });

  it('answers binding up, having asked the app through the BINDING with the secret', async () => {
    const a = app(healthy);
    const res = await handleProbe(req('probe-1'), env({ APP: a.binding }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ binding: 'up' });
    // The whole chain — route → worker → APP binding → app — is what this exercises.
    expect(a.urls).toEqual(['https://app.test/api/v1/internal/health']);
    expect(a.headers[0].get('x-status-probe-secret')).toBe('probe-1');
  });

  it('a degraded app answer does NOT take this row down: the BINDING is the only question', async () => {
    // The app's health answers 200 with per-check verdicts, so res.ok stays true
    // while one of them is down. Reading only res.ok is deliberate: other rows
    // of the status page report those checks, and folding them in here would
    // couple capabilities that fail for different reasons.
    const a = app(() => new Response('{"ok":false}', { status: 200 }));
    const res = await handleProbe(req('probe-1'), env({ APP: a.binding }));
    expect(await res.json()).toEqual({ binding: 'up' });
  });

  it('answers binding down when the app answers 5xx', async () => {
    const a = app(() => new Response('', { status: 522 }));
    const res = await handleProbe(req('probe-1'), env({ APP: a.binding }));
    expect(await res.json()).toEqual({ binding: 'down' });
  });

  it('answers binding down when the binding throws', async () => {
    const a = app(() => Promise.reject(new Error('no route to app')));
    const res = await handleProbe(req('probe-1'), env({ APP: a.binding }));
    expect(await res.json()).toEqual({ binding: 'down' });
  });

  it("reads the app's answer to the end, up or down, without judging it", async () => {
    // Left unread, the connection closes while the app may still be writing,
    // and the app logs an uncaught "Network connection lost."
    // Reading is not parsing: the verdict is still res.ok alone (see above).
    for (const status of [200, 522]) {
      let sent: Response | undefined;
      const a = app(() => (sent = new Response('{"ok":false}', { status })));
      await handleProbe(req('probe-1'), env({ APP: a.binding }));
      expect(sent?.bodyUsed).toBe(true);
    }
  });

  it('answers binding down when there is no binding at all', async () => {
    // The literal misconfiguration of the first stateless deploy.
    const res = await handleProbe(req('probe-1'), env({ APP: undefined }));
    expect(await res.json()).toEqual({ binding: 'down' });
  });
});
