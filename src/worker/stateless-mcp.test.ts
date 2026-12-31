import { describe, expect, it, vi } from 'vitest';
import { MAX_BATCH, statelessMcp, type StatelessMcpOptions } from './stateless-mcp.js';

const ENV = { APP_API_BASE: 'https://app.test' };
const CTX = { props: { pepitaToken: 'tok-1' } };

function call(method: string, opts?: StatelessMcpOptions, ctx: unknown = CTX) {
  return statelessMcp(opts).fetch(new Request('https://mcp.test/mcp', { method }), ENV, ctx);
}

describe('non-POST surface', () => {
  it('OPTIONS answers the CORS preflight', async () => {
    const res = await call('OPTIONS');
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-methods')).toContain('POST');
  });

  // The pipe stays warm ON PURPOSE — not a 405. Answering 405 teaches clients
  // there is no server→client channel, and a future list_changed notification
  // needs exactly that channel and exactly those habits.
  it('GET answers an SSE stream that opens with a comment', async () => {
    const res = await call('GET');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain(': connected');
    await reader.cancel();
  });

  it('GET with no token answers 405 at once, so a client that checks sign-in does not wait on a stream', async () => {
    const res = await statelessMcp({ anonymous: true }).fetch(new Request('https://mcp.pepita.dev/mcp'), {}, {});
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('POST, DELETE, OPTIONS');
    expect(res.headers.has('WWW-Authenticate')).toBe(false);
    expect(await res.text()).toBe('');
  });

  it('GET keeps the stream alive with periodic comments', async () => {
    const res = await call('GET', { keepaliveMs: 5 });
    const reader = res.body!.getReader();
    await reader.read(); // ': connected'
    const second = await reader.read();
    expect(new TextDecoder().decode(second.value)).toContain(': keepalive');
    await reader.cancel();
  });

  // Clients may send a termination courtesy on shutdown; the SDK client
  // throws on a non-OK answer. Nothing to terminate, no reason to alarm anyone.
  it('DELETE is a quiet 200', async () => {
    const res = await call('DELETE');
    expect(res.status).toBe(200);
  });

  it('PUT is 405', async () => {
    const res = await call('PUT');
    expect(res.status).toBe(405);
  });

  it('a missing grant is 401', async () => {
    const res = await statelessMcp().fetch(
      new Request('https://mcp.test/mcp', { method: 'POST', body: '{}' }),
      ENV,
      {} // no props — cannot happen behind OAuthProvider, but fail closed
    );
    expect(res.status).toBe(401);
  });
});

// The API client type, through the tool core's re-export (see stateless-mcp.ts).
import type { PepitaClient as PepitaApi } from '../mcp/index.js';
import { SERVER_INSTRUCTIONS, SERVER_VERSION } from '../mcp/index.js';

/** The tool tests' pattern: real registerTools, faked API client —
 *  anything a test did not stub throws by name. */
function fakeClient(overrides: Partial<PepitaApi> = {}): PepitaApi {
  return new Proxy({} as PepitaApi, {
    get(_, prop) {
      const o = overrides as Record<string | symbol, unknown>;
      if (prop in o) return o[prop];
      return () => {
        throw new Error(`unexpected client call: ${String(prop)}`);
      };
    }
  });
}

function post(
  body: unknown,
  opts?: StatelessMcpOptions,
  headers: Record<string, string> = {}
) {
  return statelessMcp(opts).fetch(
    new Request('https://mcp.test/mcp', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...headers }
    }),
    ENV,
    CTX
  );
}

describe('the POST pump', () => {
  it('initialize answers with serverInfo + instructions and NO session id', async () => {
    const res = await post({
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '0.0.0' }
      }
    });
    expect(res.status).toBe(200);
    // THE headline assertion: sessionless.
    expect(res.headers.get('mcp-session-id')).toBeNull();
    const out = (await res.json()) as {
      result: { serverInfo: { name: string; version: string }; instructions?: string };
    };
    expect(out.result.serverInfo).toMatchObject({ name: 'pepita', version: SERVER_VERSION });
    expect(out.result.instructions).toBe(SERVER_INSTRUCTIONS);
  });

  // A fresh Server instance answers without ever having seen initialize —
  // the whole stateless premise.
  it('tools/list works with NO prior initialize on the instance', async () => {
    const res = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const out = (await res.json()) as { result: { tools: { name: string }[] } };
    const names = out.result.tools.map((t) => t.name);
    expect(names).toContain('list_sites');
    // Asserted EXACTLY, not as a floor: a floor cannot notice a tool that
    // silently stopped registering, and this is the only place the WORKER's own
    // view of the surface is checked — a count taken from the registrar directly
    // never travels the worker's wire. Update it when a tool is added or removed.
    expect(names.length).toBe(54);
  });

  // The MCP Apps embed travels the worker's wire too: the tool names the
  // resource, and the resource's CSP is built from THIS worker's vars.
  it('serves the upload embed that create_upload_link points at', async () => {
    const send = (body: unknown) =>
      statelessMcp().fetch(
        new Request('https://mcp.test/mcp', {
          method: 'POST',
          body: JSON.stringify(body),
          headers: { 'content-type': 'application/json' }
        }),
        ENV,
        CTX
      );
    const tools = (await (await send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).json()) as {
      result: { tools: { name: string; _meta?: { ui?: { resourceUri?: string } } }[] };
    };
    const tool = tools.result.tools.find((t) => t.name === 'create_upload_link');
    expect(tool?._meta?.ui?.resourceUri).toBe('ui://pepita/upload');

    const read = (await (
      await send({ jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'ui://pepita/upload' } })
    ).json()) as {
      result: {
        contents: { mimeType: string; text: string; _meta: { ui: { csp: { connectDomains: string[] } } } }[];
      };
    };
    const c = read.result.contents[0];
    expect(c.mimeType).toBe('text/html;profile=mcp-app');
    expect(c._meta.ui.csp.connectDomains).toEqual(['https://app.test']);
    expect(c.text).toContain('"https://app.test"');
  });

  it('tools/call round-trips through a faked client', async () => {
    const res = await post(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_sites', arguments: {} } },
      {
        clientFactory: () =>
          fakeClient({
            listSitesWithOnboarding: (async () => ({ sites: [{ slug: 'acme' }] })) as PepitaApi['listSitesWithOnboarding']
          })
      }
    );
    const out = (await res.json()) as { result: { content: { text: string }[] } };
    expect(out.result.content[0].text).toContain('acme');
  });

  it('a notification-only body is an empty 202', async () => {
    const res = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(res.status).toBe(202);
    expect(await res.text()).toBe('');
  });

  it('an array body gets an array response', async () => {
    const res = await post([
      { jsonrpc: '2.0', id: 10, method: 'tools/list' },
      { jsonrpc: '2.0', id: 11, method: 'tools/list' }
    ]);
    const out = (await res.json()) as { id: number }[];
    expect(Array.isArray(out)).toBe(true);
    expect(out.map((r) => r.id).sort()).toEqual([10, 11]);
  });

  it(`a batch over ${MAX_BATCH} messages is refused before anything runs`, async () => {
    const batch = Array.from({ length: MAX_BATCH + 1 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'tools/list' }));
    const res = await post(batch);
    expect(res.status).toBe(400);
    const out = (await res.json()) as { error: { code: number } };
    expect(out.error.code).toBe(-32600);
    const ok = await post(batch.slice(0, MAX_BATCH));
    expect(((await ok.json()) as unknown[]).length).toBe(MAX_BATCH);
  });

  it('logs a caller-supplied slug on one line', async () => {
    const lines: string[] = [];
    const log = console.log;
    console.log = (l: string) => lines.push(l);
    try {
      await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_site_files', arguments: { slug: 'a\nmcp forged' } } }, {
        clientFactory: () => fakeClient()
      });
    } finally {
      console.log = log;
    }
    const line = lines.find((l) => l.startsWith('mcp tools/call'));
    expect(line).toBe('mcp tools/call list_site_files site=a mcp forged');
  });

  it('an unknown method is a JSON-RPC error, not a 500', async () => {
    const res = await post({ jsonrpc: '2.0', id: 3, method: 'no/such/method' });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { error: { code: number } };
    expect(out.error.code).toBe(-32601);
  });

  // A client holding a session id from an earlier server sends it on every
  // request. Ignoring it — not rejecting it — is what keeps those clients
  // working without their cooperation.
  it('an incoming Mcp-Session-Id is ignored and the request served', async () => {
    const res = await post(
      { jsonrpc: '2.0', id: 4, method: 'tools/list' },
      undefined,
      { 'mcp-session-id': 'deadbeef-from-an-old-session' }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('mcp-session-id')).toBeNull();
    const out = (await res.json()) as { result: { tools: unknown[] } };
    expect(out.result.tools.length).toBeGreaterThan(0);
  });

  it('an unparseable body is 400 with a -32700 body', async () => {
    const res = await statelessMcp().fetch(
      new Request('https://mcp.test/mcp', { method: 'POST', body: '{nope' }),
      ENV,
      CTX
    );
    expect(res.status).toBe(400);
    const out = (await res.json()) as { error: { code: number } };
    expect(out.error.code).toBe(-32700);
  });

  it('a hung tool returns a timeout error, not an eternal stream', async () => {
    const res = await post(
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'list_sites', arguments: {} } },
      {
        timeoutMs: 50,
        clientFactory: () =>
          fakeClient({
            listSitesWithOnboarding: (() => new Promise(() => {})) as PepitaApi['listSitesWithOnboarding']
          })
      }
    );
    expect(res.status).toBe(200);
    const out = (await res.json()) as { id: number; error: { code: number } };
    expect(out.id).toBe(5);
    expect(out.error.code).toBe(-32001);
  });
});

// THE APP SERVICE BINDING. This worker runs on a pepita.dev zone route, so a
// plain fetch to app.pepita.dev is a same-zone subrequest: it bypasses the
// app's Worker Route, hits the 100:: placeholder origin, and every tool
// answers 522. So every tool call must go through the APP service binding —
// the same one the OAuth exchange uses.
describe('the APP service binding carries the tool calls', () => {
  it('a tools/call with no clientFactory goes out through env.APP.fetch', async () => {
    const seen: string[] = [];
    const app = {
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = new Request(input, init);
        seen.push(req.url);
        expect(req.headers.get('authorization')).toBe('Bearer tok-1');
        return new Response(JSON.stringify({ sites: [{ slug: 'bound-acme' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }) as typeof fetch
    };
    const res = await statelessMcp().fetch(
      new Request('https://mcp.test/mcp', {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 9,
          method: 'tools/call',
          params: { name: 'list_sites', arguments: {} }
        }),
        headers: { 'content-type': 'application/json' }
      }),
      { ...ENV, APP: app },
      CTX
    );
    const out = (await res.json()) as { result: { content: { text: string }[] } };
    expect(out.result.content[0].text).toContain('bound-acme');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('https://app.test/api/v1/sites');
  });
});

// The unknown-tool error is rewritten AT THE MOMENT OF FAILURE, because the
// model reading it holds a list that says the tool exists — its natural next
// move is to retry forever. The enriched text says: don't, tell the user.
describe('the unknown-tool error cuts the retry loop', () => {
  it('an unknown TOOL NAME gets the reconnect guidance', async () => {
    const res = await post({
      jsonrpc: '2.0',
      id: 20,
      method: 'tools/call',
      params: { name: 'no_such_tool', arguments: {} }
    });
    expect(res.status).toBe(200);
    // The SDK reports an unknown tool as an isError RESULT, not a protocol
    // error — which is what guarantees the model actually reads it.
    const out = (await res.json()) as {
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(out.result.isError).toBe(true);
    const text = out.result.content[0].text;
    expect(text).toContain('no_such_tool does not exist');
    expect(text).toContain('Do not retry');
    expect(text).toContain('reconnect the pepita connector');
  });

  // The rewrite must match ONLY the SDK's unknown-tool shape — a tool that
  // exists and FAILS keeps its own error, or every upstream problem would be
  // misdiagnosed as a stale tool list.
  it('a real tool failure is left alone', async () => {
    const res = await post(
      { jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'list_sites', arguments: {} } },
      {
        clientFactory: () =>
          fakeClient({
            listSitesWithOnboarding: (async () => {
              throw new Error('upstream exploded');
            }) as PepitaApi['listSitesWithOnboarding']
          })
      }
    );
    const out = (await res.json()) as {
      result?: { isError?: boolean; content: { text: string }[] };
      error?: { message: string };
    };
    // registerTools catches tool errors into an isError result, not a protocol
    // error — either way, no reconnect guidance may appear.
    const text = out.result?.content?.[0]?.text ?? out.error?.message ?? '';
    expect(text).toContain('upstream exploded');
    expect(text).not.toContain('reconnect the pepita connector');
  });

  // Unknown METHOD (not tool) keeps the plain -32601 — that is a protocol-level
  // miss, not a tool-surface one, and the guidance would be wrong there.
  it('an unknown method is untouched', async () => {
    const res = await post({ jsonrpc: '2.0', id: 22, method: 'still/no/such' });
    const out = (await res.json()) as { error: { code: number; message: string } };
    expect(out.error.code).toBe(-32601);
    expect(out.error.message).not.toContain('reconnect');
  });
});

describe('a dead upstream is not invisible', () => {
  /** The real makeClient runs here (NO clientFactory), so the call travels the
   *  production path: registerTools → PepitaApi → the watched fetchImpl → the
   *  APP binding. That is the only way this test can prove the seam is wired. */
  function bindingEnv(respond: (url: string) => Response) {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    return {
      calls,
      env: {
        APP_API_BASE: 'https://app.test',
        INTERNAL_API_SECRET: 'internal-1',
        APP: {
          fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input instanceof Request ? input.url : input);
            calls.push({ url, init });
            return respond(url);
          }) as typeof fetch
        }
      }
    };
  }

  it('a tool whose upstream 522s still answers isError 200 — AND reports it', async () => {
    const pending: Promise<unknown>[] = [];
    const { calls, env } = bindingEnv((url) =>
      url.includes('/api/v1/internal/log-error')
        ? new Response('{"ok":true}', { status: 200 })
        : new Response('error code: 522', { status: 522 })
    );
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await statelessMcp().fetch(
      new Request('https://mcp.test/mcp', {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'list_sites', arguments: {} }
        })
      }),
      env,
      { props: { pepitaToken: 'tok-1' }, waitUntil: (p: Promise<unknown>) => pending.push(p) }
    );

    // Unchanged on the outside — this is exactly what makes such an outage
    // invisible from the outside, and the watch deliberately does NOT change it.
    expect(res.status).toBe(200);
    const payload = (await res.json()) as { result: { isError?: boolean } };
    expect(payload.result.isError).toBe(true);

    await Promise.all(pending);

    // Layer 1: the tail speaks.
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('status 522'));
    // Layer 2: the app records the failure. Without the upstream watch this
    // fails — which is the entire point of this test.
    const report = calls.find((c) => c.url.includes('/api/v1/internal/log-error'));
    expect(report, 'no upstream report was sent').toBeDefined();
    expect(new Headers(report!.init?.headers).get('x-internal-secret')).toBe('internal-1');
    const body = JSON.parse(String(report!.init?.body)) as { kind: string; detail: string };
    expect(body.kind).toBe('mcp_upstream');
    // Exact, not a `toContain` — the detail IS the administrators' whole view of
    // this failure, so method, path and status are all pinned. (Do not add a
    // `not.toContain('?')` here: list_sites has no query string, so it would
    // assert nothing. Query-stripping is proven by pathOf's own tests.)
    expect(body.detail).toBe('[mcp-upstream] GET /api/v1/sites -> status 522');
  });

  it('a 404 from the app is NOT reported — a mistyped slug is not an outage', async () => {
    const pending: Promise<unknown>[] = [];
    const { calls, env } = bindingEnv((url) =>
      url.includes('/api/v1/internal/log-error')
        ? new Response('{"ok":true}', { status: 200 })
        : new Response('not found', { status: 404 })
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await statelessMcp().fetch(
      new Request('https://mcp.test/mcp', {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'list_sites', arguments: {} }
        })
      }),
      env,
      { props: { pepitaToken: 'tok-1' }, waitUntil: (p: Promise<unknown>) => pending.push(p) }
    );
    await Promise.all(pending);

    expect(calls.some((c) => c.url.includes('/api/v1/internal/log-error'))).toBe(false);
  });

  it('a MISSING APP binding still watches — the tail speaks even though layer 2 cannot report', async () => {
    // No `APP` on env at all: the misconfiguration the watch exists to catch.
    // Proves only layer 1 (the console.error tail) — layer 2 needs `deps.app`
    // to reach the app worker and returns early without it, so no report is
    // sent here and this test does not assert one. The global `fetch` is
    // stubbed for the duration so the wrapper's fallback path is exercised
    // instead of a real network call.
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('error code: 522', { status: 522 }))
    );
    try {
      const res = await statelessMcp().fetch(
        new Request('https://mcp.test/mcp', {
          method: 'POST',
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'list_sites', arguments: {} }
          })
        }),
        { APP_API_BASE: 'https://app.test', INTERNAL_API_SECRET: 'internal-1' },
        { props: { pepitaToken: 'tok-1' } }
      );

      expect(res.status).toBe(200);
      expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('522'));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// Renamed tools get no aliases, so this path is what a model holding a stale
// tool list actually hits. `the unknown-tool error cuts the retry
// loop` above already pins the mechanism through the real McpServer, with a
// fictional name — this adds the two things that block does not:
//
//  1. it calls a RETIRED name, so it fails if anyone re-registers one as an alias,
//     which is a second and independent check on the no-alias decision; and
//  2. it asserts the SDK's raw sentence never reaches the model, which is the half
//     that would silently regress if explainUnknownTool stopped matching.
describe('a retired tool name reaches the model as an explanation', () => {
  it('explains it, names it, and never leaks the raw protocol error', async () => {
    const res = await post({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'list_video_assets', arguments: { slug: 'acme' } }
    });
    const out = (await res.json()) as {
      result: { isError?: boolean; content: { text: string }[] };
    };
    const text = out.result.content[0].text;
    expect(text).toContain('list_video_assets');
    expect(text).toMatch(/does not exist on this server/);
    expect(text).toMatch(/reconnect/i);
    expect(text).toMatch(/Do not retry/);
    expect(text).not.toMatch(/MCP error -32602/);
  });
});

/**
 * ⛔ THE TAIL LINE, and why it is tested rather than trusted.
 *
 * Without it, `wrangler tail` on this worker shows `POST /mcp — Ok` and nothing
 * else: the tool name lives in the JSON-RPC body, which the transport consumes.
 * So the one question a maintainer actually has — what are people running? —
 * has no answer there at all.
 *
 * What the test pins is the BOUNDARY, not the wording: the name and the slug go
 * out, the arguments never do. A tool's arguments carry a user's page markup,
 * an email body, a record's text — the same reason the app records a route and
 * a status and never a body. A future edit that logs `params` wholesale
 * would look like an improvement and would be a content leak.
 */
describe('the tail line', () => {
  it('names the method, the tool and the site — and no argument values', async () => {
    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((m: unknown) => {
      lines.push(String(m));
    });
    await post({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'write_site_file',
        arguments: { slug: 'acme', path: 'index.html', content: '<h1>a founder secret</h1>' }
      }
    });
    log.mockRestore();

    const line = lines.find((l) => l.startsWith('mcp '));
    expect(line).toBeDefined();
    expect(line).toContain('tools/call');
    expect(line).toContain('write_site_file');
    expect(line).toContain('site=acme');
    // ⛔ The whole point: nothing from the payload.
    expect(line).not.toContain('founder secret');
    expect(line).not.toContain('index.html');
  });

  it('still names a request that is not a tool call', async () => {
    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((m: unknown) => {
      lines.push(String(m));
    });
    await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    log.mockRestore();
    expect(lines.find((l) => l.startsWith('mcp '))).toContain('tools/list');
  });
});

describe('a caller with no account', () => {
  const KEY = 'k'.repeat(43);
  const options: unknown[] = [];
  const anonymous: StatelessMcpOptions = {
    anonymous: true,
    clientFactory: (o) => {
      options.push(o);
      return fakeClient({
        createPreview: (async () => ({ name: 'draft', url: 'https://acme-1234--draft.pepita.page', sha: 'a' })) as PepitaApi['createPreview']
      });
    }
  };
  const send = (body: unknown, headers: Record<string, string> = {}) =>
    statelessMcp(anonymous).fetch(
      new Request('https://mcp.pepita.dev/mcp', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', ...headers }
      }),
      { ...ENV, INTERNAL_API_SECRET: 'S' },
      {}
    );
  const call = (name: string, args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } });

  it('lists the same tools, each with its security schemes at the top level', async () => {
    const out = (await (await send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).json()) as {
      result: { tools: { name: string; securitySchemes?: { type: string }[] }[] };
    };
    expect(out.result.tools).toHaveLength(54);
    for (const t of out.result.tools) expect(t.securitySchemes, t.name).toBeDefined();
    expect(out.result.tools.find((t) => t.name === 'create_preview')!.securitySchemes!.map((s) => s.type)).toEqual(['noauth', 'oauth2']);
  });

  it('runs an anonymous tool with the key and the caller’s IP, and never a token', async () => {
    options.length = 0;
    const res = await send(call('create_preview', { slug: 'acme-1234', site_key: KEY }));
    expect(res.status).toBe(200);
    const out = (await res.json()) as { result: { content: { text: string }[] } };
    expect(out.result.content[0].text).toContain('https://app.test/claim/' + KEY);
    expect(options).toContainEqual({ apiBase: 'https://app.test', anonymous: { secret: 'S', ip: '203.0.113.9', key: KEY, seen: {} } });
    for (const o of options) expect(o).not.toHaveProperty('token');
  });

  it('answers a tool that needs an account with a 401 challenge', async () => {
    const res = await send(call('publish_site', { slug: 'acme-1234' }), { 'User-Agent': 'claude-code/2.1.0' });
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toContain('resource_metadata="https://mcp.pepita.dev/.well-known/oauth-protected-resource/mcp"');
    const out = (await res.json()) as { id: number; error: { message: string } };
    expect(out.id).toBe(7);
    expect(out.error.message).toMatch(/run \/mcp/);
  });

  it('answers ChatGPT with a result it can sign in from', async () => {
    const res = await send(call('publish_site', { slug: 'acme-1234' }), { 'User-Agent': 'openai-mcp/1.0.0' });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { result: { isError: boolean; _meta: Record<string, string[]> } };
    expect(out.result.isError).toBe(true);
    expect(out.result._meta['mcp/www_authenticate'][0]).toContain('resource_metadata=');
  });

  it('never logs the site key', async () => {
    const lines: string[] = [];
    const log = console.log;
    console.log = (l: string) => lines.push(l);
    try {
      await send(call('create_preview', { slug: 'acme-1234', site_key: KEY }));
    } finally {
      console.log = log;
    }
    expect(lines).toContain('mcp tools/call create_preview site=acme-1234 anonymous');
    for (const l of lines) expect(l).not.toContain(KEY);
  });

  it('fails closed without the service binding or the secret', async () => {
    const res = await statelessMcp({ anonymous: true }).fetch(
      new Request('https://mcp.pepita.dev/mcp', { method: 'POST', body: JSON.stringify(call('create_site', { name: 'x' })) }),
      ENV,
      {}
    );
    expect(res.status).toBe(503);
  });
});
