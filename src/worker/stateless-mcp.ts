import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  isJSONRPCErrorResponse,
  isJSONRPCRequest,
  isJSONRPCResultResponse,
  type JSONRPCMessage,
  type RequestId
} from '@modelcontextprotocol/sdk/types.js';
import {
  SERVER_INSTRUCTIONS,
  SERVER_VERSION,
  makeClient,
  registerResources,
  registerTools
} from '../mcp/index.js';
// The tool core re-exports the API client type as PepitaClient; aliased back.
import type { ClientOptions, PepitaClient as PepitaApi } from '../mcp/index.js';
import type { AnonymousCaller } from '../mcp/anonymous.js';
import type { AnonymousSeen } from '../platform';
import { makeUpstreamReporter, watchUpstream } from './upstream-watch.js';
import { field } from './unauthenticated.js';
import { resourceMetadataUrl, signInAnswer, withTopLevelSchemes } from './auth-required.js';

/**
 * The stateless /mcp handler.
 *
 * Every request carries everything it needs (the OAuth grant in ctx.props, the
 * question in the body), so nothing is remembered between requests: no
 * Mcp-Session-Id is ever issued, and an incoming one is deliberately ignored.
 * A per-session server (a Durable Object, say) would keep running the code it
 * started with; stateless, a deploy is live for everyone on their next request.
 */
export interface StatelessMcpOptions {
  /** SSE keepalive period. Injectable for tests; production takes the default. */
  keepaliveMs?: number;
  /** POST guard timeout — a hung upstream returns a JSON-RPC error, not an
   *  eternal stream. Generous: a tool call proxies to the app API, where a
   *  publish legitimately takes several seconds. */
  timeoutMs?: number;
  /** Test seam for the pepita API client. Production never passes it. */
  clientFactory?: (o: ClientOptions) => PepitaApi;
  /**
   * For a request with no token: the caller has no account. The tools that
   * work before sign-in run for the site whose key they are given, and the
   * rest ask for sign-in (mcp/anonymous.ts, worker/auth-required.ts).
   */
  anonymous?: boolean;
}

/** The `agents` package's serve() defaults, so clients get the CORS surface they
 *  expect. Exposing mcp-session-id is vestigial but harmless. */
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'Content-Type, Accept, Authorization, mcp-session-id, mcp-protocol-version',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': 'mcp-session-id, WWW-Authenticate',
  'Access-Control-Max-Age': '86400'
};

export function statelessMcp(opts: StatelessMcpOptions = {}) {
  const keepaliveMs = opts.keepaliveMs ?? 30_000;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  return {
    async fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> {
      if (request.method === 'OPTIONS') return new Response(null, { status: 200, headers: CORS });
      // The server→client channel, kept warm ON PURPOSE rather than 405'd:
      // a 405 teaches clients there is no such channel, and a future
      // list_changed notification needs exactly this channel and this habit.
      // Nothing is written on it yet beyond keepalives.
      //
      // With no token it is a 405, never the stream. Before using a saved
      // sign-in, Codex sends this GET to learn how sign-in works, waits for a
      // stream that never ends, and drops the server after 30 seconds. Not a 401 either: a client that
      // opens the channel after `initialize` would start sign-in, in a
      // conversation that needs none.
      if (request.method === 'GET') {
        if (opts.anonymous) return new Response(null, { status: 405, headers: { ...CORS, Allow: 'POST, DELETE, OPTIONS' } });
        return sseKeepalive(keepaliveMs);
      }
      // A client's session-termination courtesy. Nothing to terminate.
      if (request.method === 'DELETE') return new Response(null, { status: 200, headers: CORS });
      if (request.method !== 'POST') return new Response(null, { status: 405, headers: CORS });

      const props = (ctx as { props?: Record<string, unknown> }).props;
      const token = typeof props?.pepitaToken === 'string' ? props.pepitaToken : null;
      // Cannot happen behind OAuthProvider (it 401s first) — fail closed anyway.
      if (!token && !opts.anonymous) return new Response('unauthorized', { status: 401, headers: CORS });

      const { APP_API_BASE, APP, INTERNAL_API_SECRET } = env as {
        APP_API_BASE: string;
        APP?: { fetch: typeof fetch };
        INTERNAL_API_SECRET?: string;
      };
      // THE APP SERVICE BINDING IS NOT OPTIONAL IN PRODUCTION: this worker runs
      // on a pepita.dev zone route, so a plain fetch to app.pepita.dev is a
      // SAME-ZONE subrequest — it bypasses the app's Worker Route, hits the
      // 100:: placeholder origin, and every tool answers 522. `APP?` is
      // optional ONLY for the unit tests, which never dispatch a real request.
      //
      // Such an outage would otherwise be INVISIBLE, which is what
      // `watchUpstream` is here to end: a tool catches its own failure, wraps
      // it into an `isError` result, and the worker returns a clean 200. The
      // wrapper sees the transport, so "the app answered 404" and "the app did
      // not answer" stop looking identical. It is transparent — the response
      // and any throw pass through untouched.
      const report = makeUpstreamReporter({
        app: APP,
        apiBase: APP_API_BASE,
        secret: INTERNAL_API_SECRET,
        waitUntil: (ctx as { waitUntil?: (p: Promise<unknown>) => void }).waitUntil?.bind(ctx)
      });
      // The wrapper is applied UNCONDITIONALLY — falling back to the global
      // `fetch` INSIDE it rather than skipping it around a missing `APP` —
      // because a missing APP binding is exactly the misconfiguration this
      // whole mechanism exists to catch: `makePepitaApi` would otherwise
      // fall back to the raw global `fetch` (unwatched) the moment `APP` is
      // absent, which is precisely the case where every tool call is about to
      // 522 in silence. Layer 2 still cannot report here — `makeUpstreamReporter`
      // needs `deps.app` to reach the app worker and returns early without it —
      // so the console.error tail (layer 1) is the WHOLE signal for a missing
      // binding. That is the intended division of labour: the tail needs
      // nothing but the worker running, layer 2 needs the binding it is
      // reporting the absence of, and layer 3 (the status page's own probe)
      // is what still sees an outage this shape can't self-report.
      const fetchImpl = watchUpstream(APP ? (APP.fetch.bind(APP) as typeof fetch) : fetch, report);
      const make = (o: ClientOptions): PepitaApi =>
        opts.clientFactory ? opts.clientFactory(o) : makeClient({ ...o, fetchImpl });

      if (opts.anonymous) {
        // ⛔ THE SECRET AND THE CALLER'S IP TRAVEL ONLY OVER THE BINDING. Without
        // it they would go out over the public hostname, so fail closed.
        if (!opts.clientFactory && (!APP || !INTERNAL_API_SECRET)) {
          return json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'pepita is not reachable just now.' } }, 503);
        }
        const ip = request.headers.get('CF-Connecting-IP') ?? '';
        const caller: AnonymousCaller = {
          appOrigin: APP_API_BASE,
          clientFor(key) {
            const seen: AnonymousSeen = {};
            return { client: make({ apiBase: APP_API_BASE, anonymous: { secret: INTERNAL_API_SECRET ?? '', ip, key, seen } }), seen };
          }
        };
        return handlePost(request, caller.clientFor().client, { appOrigin: APP_API_BASE }, timeoutMs, caller);
      }
      return handlePost(request, make({ apiBase: APP_API_BASE, token: token! }), { appOrigin: APP_API_BASE }, timeoutMs);
    }
  };
}

/**
 * The per-request lifecycle: parse → fresh McpServer + every tool and the upload
 * embed resource → pump the message(s) through a linked in-memory pair → collect
 * responses by request id
 * → one plain JSON answer. The server instance lives for exactly one HTTP
 * request; there is nothing to remember and nothing that can go stale.
 */
/** The most messages one POST may batch. */
export const MAX_BATCH = 20;

async function handlePost(
  request: Request,
  client: PepitaApi,
  embed: { appOrigin: string },
  timeoutMs: number,
  anonymous?: AnonymousCaller
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    // Malformed input is an HTTP-level 400 per the streamable-HTTP spec, with
    // the JSON-RPC parse error as the body.
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }

  // The newest protocol revision sends one message per POST; pre-2025-06-18
  // revisions batched. Accept both, respond in kind.
  const isBatch = Array.isArray(body);
  const messages = (isBatch ? (body as JSONRPCMessage[]) : [body as JSONRPCMessage]);
  // Each message can call the app, so one POST may not fan out without limit.
  if (messages.length > MAX_BATCH) {
    return json(
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: `A batch may hold at most ${MAX_BATCH} messages.` } },
      400
    );
  }
  const pendingIds = new Set<RequestId>(messages.filter(isJSONRPCRequest).map((m) => m.id));

  /**
   * ONE LINE PER REQUEST, so `wrangler tail` says WHAT was run.
   *
   * Without it the tail reads `POST /mcp — Ok` and nothing else: the tool name
   * lives in the JSON-RPC body, and the body is consumed by the transport a few
   * lines down. Operationally that is the difference between seeing traffic and
   * seeing use — the app records the HTTP route a tool reached, which is a
   * coarse approximation (one route serves several tools, and a tool that never
   * calls the app leaves no record at all).
   *
   * ⛔ THE NAME AND THE SLUG, NEVER THE ARGUMENTS. A tool's arguments carry a
   * user's page markup, an email body, a record's text, an image URL — the
   * same reason the app records a route and a status and never a body.
   * The slug is in because it is the one thing that makes a line actionable
   * ("which site broke"), and it is already in every URL the app logs.
   */
  for (const m of messages) {
    if (!isJSONRPCRequest(m)) continue;
    const params = (m as { params?: { name?: unknown; arguments?: { slug?: unknown } } }).params;
    const tool = m.method === 'tools/call' && typeof params?.name === 'string' ? params.name : null;
    // Only a tool call HAS arguments; reading them for `initialize` or
    // `tools/list` looked at a field that is never there, which invites the next
    // reader to wonder what those methods carry. They carry nothing.
    const slug = tool && typeof params?.arguments?.slug === 'string' ? params.arguments.slug : null;
    // Caller-supplied, so escaped: a newline would forge a second log line.
    // ⛔ NEVER `site_key`: it is the only thing that holds a site built before
    // sign-in, and it is an argument like any other.
    console.log(
      `mcp ${field(m.method)}${tool ? ` ${field(tool)}` : ''}${slug ? ` site=${field(slug)}` : ''}` +
        (anonymous ? ' anonymous' : '')
    );
  }

  // Notifications (and stray responses) only — nothing to answer. A stateless
  // server has no reaction to `notifications/initialized` beyond accepting it.
  if (pendingIds.size === 0) return new Response(null, { status: 202, headers: CORS });

  const server = new McpServer(
    { name: 'pepita', version: SERVER_VERSION },
    { instructions: SERVER_INSTRUCTIONS }
  );
  registerTools(server, client, anonymous);
  // The MCP Apps upload dropzone `create_upload_link` points at. Beside
  // registerTools, not inside it: the tool tests' fake servers only register tools.
  registerResources(server, embed);

  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
  const responses: JSONRPCMessage[] = [];
  let settle!: () => void;
  const allAnswered = new Promise<void>((resolve) => {
    settle = resolve;
  });
  // Set BEFORE connect: InMemoryTransport delivers straight into onmessage
  // when it is present, and queues otherwise — a late handler would reorder.
  clientEnd.onmessage = (msg) => {
    if (isJSONRPCResultResponse(msg) || isJSONRPCErrorResponse(msg)) {
      // An error response's id is optional in the SDK's types (JSON-RPC allows
      // a null id on unparseable input); one without an id correlates to no
      // pending request, so it is dropped like any stray response.
      if (msg.id !== undefined && pendingIds.delete(msg.id)) {
        responses.push(withTopLevelSchemes(explainUnknownTool(msg)));
        if (pendingIds.size === 0) settle();
      }
    }
    // Server-emitted notifications have nobody to go to here — dropped. The
    // GET stream is where server→client traffic would live.
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await server.connect(serverEnd);
    for (const m of messages) await clientEnd.send(m);
    const timedOut = await Promise.race([
      allAnswered.then(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), timeoutMs);
      })
    ]);
    if (timedOut) {
      // Answer what never came back, so the client gets a response per id
      // instead of a hung request it can only abandon.
      for (const id of pendingIds) {
        responses.push({
          jsonrpc: '2.0',
          id,
          error: { code: -32001, message: `no response within ${timeoutMs}ms` }
        });
      }
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    await server.close().catch(() => {});
  }

  // A tool that needs an account, called without one: ask for sign-in the way
  // this client understands (worker/auth-required.ts).
  const signIn = signInAnswer(responses, request.headers.get('User-Agent'), resourceMetadataUrl(request.url));
  if (signIn.kind === 'challenge') {
    return new Response(JSON.stringify(isBatch ? signIn.body : signIn.body[0]), {
      status: 401,
      headers: { ...CORS, 'Content-Type': 'application/json', 'WWW-Authenticate': signIn.header }
    });
  }
  const answered = signIn.kind === 'results' ? signIn.responses : responses;
  return json(isBatch ? answered : answered[0], 200);
}

/**
 * The SDK answers an unknown tool name NOT with a protocol error but with an
 * `isError: true` TOOL RESULT reading "MCP error -32602: Tool X not found"
 * (probed against @modelcontextprotocol/sdk@1.29 — the McpError thrown inside
 * its CallTool handler is caught into a result). Good for us: a tool result is
 * the one thing guaranteed to land in front of the model. Bad as it stands:
 * the model reading it holds a LIST that says the tool exists, so its natural
 * next move is to retry, forever. This is the one place that loop can be cut —
 * the moment of failure, in the words the model actually reads. An upfront
 * warning in SERVER_INSTRUCTIONS would ride in every session's context for a
 * case that almost never happens; this text costs nothing until it is needed.
 *
 * "Tell the user" rather than "re-initialize", because re-initializing — like
 * tools/list itself — is a protocol move only the CLIENT can make, and this
 * channel reaches only the model. Telling the user is the one recovery the
 * model can actually perform.
 *
 * It also catches a hallucinated tool name and a genuinely removed tool, so
 * it guards even the day an alias is dropped. The match is deliberately exact
 * (the SDK's own sentence, anchored): a real tool that FAILS keeps its own
 * error text, or every upstream problem would be misdiagnosed as a stale list.
 */
function explainUnknownTool(msg: JSONRPCMessage): JSONRPCMessage {
  if (!isJSONRPCResultResponse(msg)) return msg;
  const result = msg.result as {
    isError?: boolean;
    content?: { type: string; text?: string }[];
  };
  if (result.isError !== true || !Array.isArray(result.content)) return msg;
  const first = result.content[0];
  if (first?.type !== 'text' || typeof first.text !== 'string') return msg;
  const m = /^MCP error -32602: Tool (.+) not found$/.exec(first.text);
  if (!m) return msg;
  return {
    ...msg,
    result: {
      ...result,
      content: [
        {
          type: 'text',
          text:
            `Tool ${m[1]} does not exist on this server. The pepita tool surface may have ` +
            `changed since this conversation started, and this session's tool list cannot be ` +
            `refreshed from here. Do not retry this call. Tell the user to reconnect the ` +
            `pepita connector (or start a new conversation) to pick up the current tools.`
        },
        ...result.content.slice(1)
      ]
    }
  } as JSONRPCMessage;
}

function json(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' }
  });
}

function sseKeepalive(intervalMs: number): Response {
  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // An immediate comment so the response starts streaming at once — an
      // SSE response with no bytes yet is the one intermediaries buffer.
      controller.enqueue(enc.encode(': connected\n\n'));
      timer = setInterval(() => {
        try {
          controller.enqueue(enc.encode(': keepalive\n\n'));
        } catch {
          if (timer !== undefined) clearInterval(timer);
        }
      }, intervalMs);
    },
    cancel() {
      if (timer !== undefined) clearInterval(timer);
    }
  });
  return new Response(stream, {
    status: 200,
    headers: { ...CORS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' }
  });
}
