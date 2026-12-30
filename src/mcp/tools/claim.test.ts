import { describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { PepitaHttpError, type PepitaApi, type WorkspaceRef } from '../../platform';
import type { ToolResult } from './result.js';
import { registerClaimTools } from './claim.js';

type Handler = (args: { site_key: string; workspace?: string }) => Promise<ToolResult>;

function claimTool(client: Partial<PepitaApi>): Handler {
  let handler: Handler | undefined;
  const server = {
    registerTool(_name: string, _config: unknown, h: Handler) {
      handler = h;
    }
  } as unknown as McpServer;
  registerClaimTools(server, client as PepitaApi);
  return handler!;
}

const text = (r: ToolResult) => r.content[0].text;
const WORKSPACES = [
  { id: 'ws1', name: 'Acme', can: { createSite: true } },
  { id: 'ws2', name: 'Agency', can: { createSite: true } }
] as WorkspaceRef[];

describe('claim_site', () => {
  it('claims, and names the slug to use, the editor and that nothing went live', async () => {
    const asked: unknown[] = [];
    const run = claimTool({
      claimSite: async (key, ws) => {
        asked.push([key, ws]);
        return { slug: 'acme-1234', name: 'Acme', workspace: { id: 'ws1', name: 'Acme' }, editorUrl: '/sites/acme-1234/editor' };
      }
    });
    const r = await run({ site_key: ' KEY ' });
    expect(asked).toEqual([['KEY', undefined]]);
    expect(r.isError).toBeFalsy();
    expect(text(r)).toContain('Claimed acme-1234 ("Acme") in the workspace "Acme"');
    expect(text(r)).toContain('Use the slug acme-1234 from now on, without site_key');
    expect(text(r)).toMatch(/goes live when you call publish_site/);
    expect(text(r)).toContain('https://app.pepita.dev/sites/acme-1234/editor');
  });

  it('says so when the site is already in the account', async () => {
    const run = claimTool({
      claimSite: async () => ({ slug: 'acme-1234', name: 'Acme', alreadyClaimed: true, editorUrl: '/sites/acme-1234/editor' })
    });
    expect(text(await run({ site_key: 'KEY' }))).toMatch(/is already in this account/);
  });

  it('finds the workspace by name, and names the choices on a miss', async () => {
    const asked: unknown[] = [];
    const run = claimTool({
      listWorkspaces: async () => WORKSPACES,
      claimSite: async (key, ws) => {
        asked.push(ws);
        return { slug: 'acme-1234', name: 'Acme', editorUrl: '' };
      }
    });
    await run({ site_key: 'KEY', workspace: 'agency' });
    expect(asked).toEqual(['ws2']);
    const miss = await run({ site_key: 'KEY', workspace: 'Nope' });
    expect(miss.isError).toBe(true);
    expect(text(miss)).toContain('"Acme", "Agency"');
  });

  it('passes the app’s refusals on in its own words', async () => {
    for (const [status, code, message] of [
      [400, 'workspace_required', 'Choose a workspace: Acme, Agency.'],
      [403, 'limit_reached', 'You have reached your website limit. See Settings → Billing.'],
      [410, 'unavailable', 'This draft is no longer available.']
    ] as const) {
      const run = claimTool({
        claimSite: async () => {
          throw new PepitaHttpError(status, message, code);
        }
      });
      const r = await run({ site_key: 'KEY' });
      expect(r.isError).toBe(true);
      expect(text(r)).toContain(message);
    }
  });
});
