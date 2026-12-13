import { describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { PepitaHttpError, type PepitaApi, type WorkspaceRef } from '../../platform';
import { registerSiteTools, resolveWorkspace } from './sites';

/** Workspaces: `list_sites` names each site's workspace and `create_site` takes one. */
const ws = (id: string, name: string, createSite = true): WorkspaceRef => ({
  id,
  name,
  role: createSite ? 'owner' : 'admin',
  can: { createSite }
});

type Handler = (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;

function tools(client: Partial<PepitaApi>, descriptions = new Map<string, string>()) {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool(name: string, config: { description?: string }, handler: Handler) {
      handlers.set(name, handler);
      descriptions.set(name, config.description ?? '');
    }
  } as unknown as McpServer;
  registerSiteTools(server, client as PepitaApi);
  return handlers;
}

describe('resolveWorkspace', () => {
  const mine = [ws('w1', 'Acme Studio'), ws('w2', 'Client Co'), ws('w3', 'Only editing', false)];

  it('finds a workspace by id or by its name in any case', () => {
    expect(resolveWorkspace('w2', mine)).toEqual({ id: 'w2' });
    expect(resolveWorkspace(' acme studio ', mine)).toEqual({ id: 'w1' });
  });

  it('refuses one the account cannot create in, naming the choices', () => {
    expect(resolveWorkspace('Only editing', mine)).toEqual({
      error: 'No workspace "Only editing" you can create websites in. Yours: "Acme Studio", "Client Co".'
    });
  });
});

describe('the site tools', () => {
  it('list_sites names the workspace of each site', async () => {
    const out = await tools({
      listSitesWithOnboarding: async () => ({
        sites: [{ slug: 'acme-1111', name: 'Acme', createdAt: 1, workspace: { id: 'w1', name: 'Acme Studio' } }]
      })
    }).get('list_sites')!({});
    expect(out.content[0].text).toContain('workspace: "Acme Studio"');
  });

  // Onboarding: the note is there while the server sends a stage, and the
  // text is the plain list when it does not.
  describe('list_sites onboarding note', () => {
    const site = { slug: 'acme-1111', name: 'Acme', createdAt: 1, workspace: null };
    const run = async (body: Awaited<ReturnType<PepitaApi['listSitesWithOnboarding']>>) =>
      (await tools({ listSitesWithOnboarding: async () => body }).get('list_sites')!({})).content[0].text;

    it('is absent without a stage', async () => {
      expect(await run({ sites: [] })).toBe('No sites yet.');
      expect(await run({ sites: [site] })).toBe('acme-1111 ("Acme")\n  live: https://acme-1111.pepita.page');
    });

    it('sends a founder with no site to the app, never to create_site', async () => {
      const text = await run({ sites: [], onboarding: { stage: 'no_site' } });
      expect(text).toMatch(/^No sites yet\.\n\nonboarding: /);
      expect(text).toContain('https://app.pepita.dev/sites/new/connect');
      expect(text).toContain('must not create one');
      expect(text).toContain("get_building_guide('onboarding')");
    });

    it('names the next step for drafting and previewed', async () => {
      expect(await run({ sites: [site], onboarding: { stage: 'drafting' } })).toContain('create_preview');
      expect(await run({ sites: [site], onboarding: { stage: 'previewed' } })).toContain('publish only when they say yes');
    });

    it('still points at the guide for a stage it does not know', async () => {
      const text = await run({ sites: [site], onboarding: { stage: 'later' as never } });
      expect(text).toContain('(stage: later)');
      expect(text).toContain("get_building_guide('onboarding')");
    });
  });

  it('create_site sends the workspace it resolved', async () => {
    let sent: unknown;
    const out = await tools({
      listWorkspaces: async () => [ws('w1', 'Acme Studio'), ws('w2', 'Client Co')],
      createSite: async (_name, opts) => {
        sent = opts?.workspaceId;
        return { slug: 'shop-2222', name: 'Shop', liveUrl: 'https://shop-2222.pepita.page', workspace: { id: 'w2', name: 'Client Co' } };
      }
    }).get('create_site')!({ name: 'Shop', workspace: 'client co' });
    expect(sent).toBe('w2');
    expect(out.content[0].text).toContain('in the workspace "Client Co"');
  });

  it("create_site tells the owner the server's billing note, with its link", async () => {
    const note = 'Its owner can switch to Agency in the browser, in Settings → Billing: https://app.pepita.dev/sites?account=billing';
    const out = await tools({
      createSite: async () => ({ slug: 'shop-2222', liveUrl: 'https://shop-2222.pepita.page', billingNote: note })
    }).get('create_site')!({ name: 'Shop' });
    expect(out.isError).toBeFalsy();
    expect(out.content[0].text).toContain(`Tell the owner: ${note}`);
  });

  it("create_site passes the server's ambiguity refusal through, so the model can ask", async () => {
    const out = await tools({
      createSite: async () => {
        throw new Error('Say which workspace the website goes in: Acme Studio, Client Co.');
      }
    }).get('create_site')!({ name: 'Shop' });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('Say which workspace the website goes in: Acme Studio, Client Co.');
  });

  // Websites aren't sold, so the description names the limit and where it's
  // raised, and no price.
  it('create_site says websites cost nothing, where the limit is raised, and names no price', () => {
    const descriptions = new Map<string, string>();
    tools({}, descriptions);
    const text = descriptions.get('create_site')!;
    expect(text).toContain('Websites themselves cost nothing');
    expect(text).toContain('Settings → Billing');
    expect(text).not.toMatch(/\$\s?\d|extra website/i);
  });

  it("create_site passes the server's limit refusal through, naming the limit", async () => {
    const message = 'This account includes 200 websites. Its owner can switch plans in Settings → Billing for more.';
    const out = await tools({
      createSite: async () => {
        throw new PepitaHttpError(403, message, 'agency_needed');
      }
    }).get('create_site')!({ name: 'Shop' });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain(message);
  });
});
