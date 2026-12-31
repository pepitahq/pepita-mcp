/**
 * Asking for sign-in when a caller with no account calls a tool that needs one.
 *
 * The tool answers with a marker (mcp/anonymous.ts). Here it becomes what the
 * client understands:
 *
 * - Most clients (Claude, Claude Code, Codex) get an HTTP 401 with
 *   `WWW-Authenticate` and `resource_metadata`, as for a bare request today:
 *   that is what starts their sign-in.
 * - ChatGPT, known by its User-Agent, gets a 200 with the tool's error result
 *   carrying `_meta["mcp/www_authenticate"]`, which is how it asks for sign-in
 *   in the middle of a conversation.
 *
 * Both carry a line the model can repeat: what needs signing in, and for the
 * command-line clients, the command to run.
 */
import { isJSONRPCResultResponse, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { authRequiredTool, missingSiteKey } from '../mcp/anonymous.js';

/** The protected-resource metadata for `/mcp`, on the worker's own origin. */
export function resourceMetadataUrl(requestUrl: string): string {
  return `${new URL(requestUrl).origin}/.well-known/oauth-protected-resource/mcp`;
}

/** The header value: the provider's own, plus why. */
export function challenge(metadataUrl: string, description: string): string {
  const safe = description.replace(/["\\]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `Bearer realm="OAuth", resource_metadata="${metadataUrl}", error="invalid_token", error_description="${safe}"`;
}

export function isChatGpt(userAgent: string | null): boolean {
  return /openai-mcp/i.test(userAgent ?? '');
}

/** What the model reads, worded for the client that will show it. `missingKey`:
 *  the tool also works before sign-in, for a site whose key it was not given. */
export function signInLine(userAgent: string | null, tool: string, missingKey = false): string {
  const ua = userAgent ?? '';
  const how = /claude-code/i.test(ua)
    ? 'Ask them to run /mcp, choose pepita and sign in, then try again.'
    : /codex/i.test(ua)
      ? 'Ask them to run `codex mcp login pepita`, then try again.'
      : 'Their app now offers to connect pepita: ask them to sign in there, then try again.';
  if (missingKey) {
    return (
      `${tool} needs the person to sign in to pepita first. ${how} ` +
      'Only if you built this site for them before they signed in: call this again with the ' +
      'site_key create_site answered with instead. If they have no account and no site yet, call create_site.'
    );
  }
  return (
    `${tool} needs the person to sign in to pepita first. ${how} ` +
    'If you built a site for them before they signed in, call claim_site with its site_key once they have.'
  );
}

export type SignInAnswer =
  | { kind: 'none' }
  /** Answer the whole POST with a 401. */
  | { kind: 'challenge'; header: string; body: JSONRPCMessage[] }
  /** Answer as usual, with these results in place of the markers. */
  | { kind: 'results'; responses: JSONRPCMessage[] };

/** What to answer when one of `responses` asks for sign-in. */
export function signInAnswer(responses: JSONRPCMessage[], userAgent: string | null, metadataUrl: string): SignInAnswer {
  const asking = responses.flatMap((m) => {
    if (!isJSONRPCResultResponse(m)) return [];
    const tool = authRequiredTool(m.result);
    return tool ? [{ id: m.id, tool, missingKey: missingSiteKey(m.result) }] : [];
  });
  if (asking.length === 0) return { kind: 'none' };

  if (isChatGpt(userAgent)) {
    return {
      kind: 'results',
      responses: responses.map((m) => {
        if (!isJSONRPCResultResponse(m)) return m;
        const tool = authRequiredTool(m.result);
        if (!tool) return m;
        const line = signInLine(userAgent, tool, missingSiteKey(m.result));
        return {
          ...m,
          result: {
            content: [{ type: 'text', text: line }],
            isError: true,
            _meta: { 'mcp/www_authenticate': [challenge(metadataUrl, line)] }
          }
        } as JSONRPCMessage;
      })
    };
  }

  const line = signInLine(userAgent, asking[0].tool, asking[0].missingKey);
  return {
    kind: 'challenge',
    header: challenge(metadataUrl, line),
    body: asking.map(({ id, tool, missingKey }) => ({
      jsonrpc: '2.0',
      id,
      error: { code: -32001, message: signInLine(userAgent, tool, missingKey) }
    })) as JSONRPCMessage[]
  };
}

/**
 * `tools/list` with each tool's `securitySchemes` at the top level as well as
 * in `_meta`: newer clients read the field, older ones the `_meta` copy, and
 * the SDK only passes `_meta` through.
 */
export function withTopLevelSchemes(message: JSONRPCMessage): JSONRPCMessage {
  if (!isJSONRPCResultResponse(message)) return message;
  const tools = (message.result as { tools?: unknown }).tools;
  if (!Array.isArray(tools)) return message;
  return {
    ...message,
    result: {
      ...message.result,
      tools: tools.map((t: { _meta?: { securitySchemes?: unknown } }) =>
        t._meta?.securitySchemes ? { ...t, securitySchemes: t._meta.securitySchemes } : t
      )
    }
  } as JSONRPCMessage;
}
