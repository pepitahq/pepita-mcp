import { describe, expect, it } from 'vitest';
import { frontDoor } from './front-door.js';

const handler = (name: string) => ({ fetch: async () => new Response(name) });
const door = frontDoor(handler('provider'), handler('anonymous'));
const CTX = {} as ExecutionContext;

async function to(env: Record<string, string>, path: string, init: RequestInit = { method: 'POST' }) {
  return (await door.fetch(new Request(`https://mcp.pepita.dev${path}`, init), env, CTX)).text();
}

describe('frontDoor', () => {
  it('sends everything to the provider while the switch is off', async () => {
    expect(await to({}, '/mcp')).toBe('provider');
    expect(await to({ ANONYMOUS_SITES: 'off' }, '/mcp')).toBe('provider');
  });

  it('sends a request with no token to the anonymous handler once it is on', async () => {
    for (const method of ['POST', 'GET', 'DELETE']) expect(await to({ ANONYMOUS_SITES: 'on' }, '/mcp', { method }), method).toBe('anonymous');
  });

  it('leaves a token, even a wrong one, to the provider', async () => {
    expect(await to({ ANONYMOUS_SITES: 'on' }, '/mcp', { method: 'POST', headers: { Authorization: 'Bearer wrong' } })).toBe('provider');
  });

  it('leaves every other path and the preflight to the provider', async () => {
    const on = { ANONYMOUS_SITES: 'on' };
    expect(await to(on, '/mcp', { method: 'OPTIONS' })).toBe('provider');
    for (const path of ['/mcp/x', '/authorize', '/token', '/register', '/.well-known/oauth-protected-resource/mcp']) {
      expect(await to(on, path), path).toBe('provider');
    }
  });
});
