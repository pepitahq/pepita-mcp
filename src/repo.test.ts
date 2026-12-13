import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTools } from './mcp/tools';
import { SERVER_VERSION } from './mcp/version';

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

interface ToolConfig {
  title?: string;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean };
}

/** What the README's tool table must say about each tool, from the tools themselves. */
function registered(): Map<string, string> {
  const out = new Map<string, string>();
  const server = {
    registerTool(name: string, c: ToolConfig) {
      const kind = c.annotations?.readOnlyHint ? 'read-only' : c.annotations?.destructiveHint ? 'destructive' : '';
      out.set(name, `${c.title ?? c.annotations?.title ?? ''} | ${kind}`);
    }
  };
  registerTools(server as unknown as McpServer, {} as never);
  return out;
}

function readmeTable(): Map<string, string> {
  const block = read('README.md').split('<!-- tools:start -->')[1]?.split('<!-- tools:end -->')[0] ?? '';
  const out = new Map<string, string>();
  for (const m of block.matchAll(/^\| `([a-z_]+)` \| (.*?) \|\s*(.*?)\s*\|$/gm)) out.set(m[1], `${m[2]} | ${m[3]}`);
  return out;
}

describe('the README', () => {
  it('lists every tool, with its title and kind, and nothing else', () => {
    const want = registered();
    const have = readmeTable();
    expect([...have.keys()].sort()).toEqual([...want.keys()].sort());
    for (const [name, row] of want) expect(have.get(name), name).toBe(row);
  });
});

describe('the version', () => {
  it('is the same in package.json, server.json and SERVER_VERSION', () => {
    expect(JSON.parse(read('package.json')).version).toBe(SERVER_VERSION);
    expect(JSON.parse(read('server.json')).version).toBe(SERVER_VERSION);
  });

  it('has a CHANGELOG section', () => {
    expect(read('CHANGELOG.md')).toContain(`## [${SERVER_VERSION}]`);
  });
});
