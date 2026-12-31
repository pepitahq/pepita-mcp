import { describe, expect, it } from 'vitest';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { authRequired } from '../mcp/anonymous.js';
import { challenge, isChatGpt, resourceMetadataUrl, signInAnswer, signInLine, withTopLevelSchemes } from './auth-required.js';

const META = 'https://mcp.pepita.dev/.well-known/oauth-protected-resource/mcp';
const asking = (id: number, tool: string) => ({ jsonrpc: '2.0', id, result: authRequired(tool) }) as JSONRPCMessage;
const plain = (id: number) => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'ok' }] } }) as JSONRPCMessage;

describe('the challenge', () => {
  it('is the provider’s header, with a reason that can’t break out of its quotes', () => {
    expect(challenge(META, 'say "hi"\nthere')).toBe(
      `Bearer realm="OAuth", resource_metadata="${META}", error="invalid_token", error_description="say hi there"`
    );
  });

  it('points at the worker’s own metadata', () => {
    expect(resourceMetadataUrl('https://mcp.pepita.dev/mcp')).toBe(META);
  });
});

describe('signInLine', () => {
  it('names the command for the command-line clients', () => {
    expect(signInLine('claude-code/2.1.0', 'publish_site')).toMatch(/run \/mcp, choose pepita/);
    expect(signInLine('codex_cli_rs/0.80.0', 'publish_site')).toMatch(/codex mcp login pepita/);
    expect(signInLine('Mozilla/5.0', 'publish_site')).toMatch(/offers to connect pepita/);
  });

  it('says what needs signing in, and what to do with a site built before', () => {
    const line = signInLine(null, 'publish_site');
    expect(line).toMatch(/^publish_site needs the person to sign in/);
    expect(line).toMatch(/claim_site with its site_key/);
  });
});

describe('a missing site_key', () => {
  const missing = { jsonrpc: '2.0', id: 1, result: authRequired('get_site_status', true) } as JSONRPCMessage;

  it('asks for sign-in first, then says how to reach a site built before it', () => {
    const line = signInLine('claude-code/2', 'get_site_status', true);
    expect(line).toMatch(/^get_site_status needs the person to sign in/);
    expect(line).toMatch(/again with the site_key create_site answered with/);
    expect(line).not.toMatch(/claim_site/);
  });

  it('starts sign-in in every client, with that line', () => {
    const most = signInAnswer([missing], 'claude-code/2', META);
    expect(most).toMatchObject({ kind: 'challenge', body: [{ error: { message: signInLine('claude-code/2', 'get_site_status', true) } }] });
    const chatGpt = signInAnswer([missing], 'openai-mcp/1.0.0', META);
    const line = signInLine('openai-mcp/1.0.0', 'get_site_status', true);
    expect(chatGpt).toMatchObject({ kind: 'results', responses: [{ result: { content: [{ text: line }] } }] });
    expect(JSON.stringify(chatGpt)).not.toContain('pepita/');
  });
});

describe('signInAnswer', () => {
  it('does nothing when no tool asked', () => {
    expect(signInAnswer([plain(1)], 'claude-code/2', META)).toEqual({ kind: 'none' });
  });

  it('answers a 401 challenge for most clients', () => {
    const a = signInAnswer([asking(1, 'publish_site')], 'claude-code/2', META);
    expect(a.kind).toBe('challenge');
    if (a.kind !== 'challenge') return;
    expect(a.header).toContain(`resource_metadata="${META}"`);
    expect(a.header).toContain('error="invalid_token"');
    expect(a.body).toEqual([{ jsonrpc: '2.0', id: 1, error: { code: -32001, message: signInLine('claude-code/2', 'publish_site') } }]);
  });

  it('answers ChatGPT with the result and its _meta challenge, leaving the rest', () => {
    expect(isChatGpt('openai-mcp/1.0.0')).toBe(true);
    const a = signInAnswer([plain(1), asking(2, 'publish_site')], 'openai-mcp/1.0.0', META);
    expect(a.kind).toBe('results');
    if (a.kind !== 'results') return;
    expect(a.responses[0]).toEqual(plain(1));
    const r = (a.responses[1] as unknown as { result: { isError: boolean; content: { text: string }[]; _meta: Record<string, string[]> } }).result;
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/^publish_site needs the person to sign in/);
    expect(r._meta['mcp/www_authenticate']).toEqual([challenge(META, r.content[0].text)]);
    expect(r._meta['pepita/auth_required']).toBeUndefined();
  });
});

describe('withTopLevelSchemes', () => {
  it('copies each tool’s schemes to the top level', () => {
    const schemes = [{ type: 'noauth' }];
    const out = withTopLevelSchemes({ jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'a', _meta: { securitySchemes: schemes } }, { name: 'b' }] } } as JSONRPCMessage);
    expect((out as unknown as { result: { tools: unknown[] } }).result.tools).toEqual([
      { name: 'a', _meta: { securitySchemes: schemes }, securitySchemes: schemes },
      { name: 'b' }
    ]);
  });
});
