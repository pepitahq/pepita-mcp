import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { siteEditorUrl, siteLiveUrl, type PepitaApi } from '../../platform';
import { fail, failed, ok } from './result.js';
import { nameAndTag } from './naming.js';
import { resolveWorkspace } from './sites.js';

/**
 * `claim_site`: a site built before the person signed in, moved into their
 * account once they have. The same claim as the link every anonymous answer
 * carries, so whichever they use first wins, and the other then says so.
 */
export function registerClaimTools(server: McpServer, client: PepitaApi): void {
  server.registerTool(
    'claim_site',
    {
      title: 'Claim site',
      description:
        'Move a site built before the person signed in into their pepita account, by its site_key. ' +
        'Call it once they have signed in. Afterwards the site is theirs: use the slug this answers ' +
        'with and no site_key. Without `workspace` it goes into the only workspace they can create ' +
        'websites in; if that is ambiguous the call fails naming them, so ask which. At the website ' +
        'limit it fails with a message about Settings → Billing: pass it on, do not retry, and never ' +
        'name a price. ' +
        'Docs: https://pepita.dev/developers/#claim_site',
      inputSchema: {
        site_key: z.string().describe('the site_key create_site answered with'),
        workspace: z
          .string()
          .optional()
          .describe('the workspace to put it in: its exact name as list_sites shows it, or its id')
      },
      annotations: { title: 'Claim site', readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    },
    async ({ site_key, workspace }) => {
      try {
        let workspaceId: string | undefined;
        if (workspace) {
          const resolved = resolveWorkspace(workspace, await client.listWorkspaces());
          if ('error' in resolved) return fail(`claim_site: ${resolved.error}`);
          workspaceId = resolved.id;
        }
        const r = await client.claimSite(site_key.trim(), workspaceId);
        const where = r.workspace ? ` in the workspace "${r.workspace.name}"` : '';
        const head = r.alreadyClaimed
          ? `${nameAndTag(r.slug, r.name)} is already in this account${where}.`
          : `Claimed ${nameAndTag(r.slug, r.name)}${where}. It is the person's site now, with its history and preview links.`;
        return ok(
          `${head}\n` +
            `Use the slug ${r.slug} from now on, without site_key. Its address ${siteLiveUrl(r.slug)} ` +
            'shows only the starter page: the work done so far goes live when you call publish_site, ' +
            'so ask the person first.\n' +
            `Open it in the editor: ${siteEditorUrl(r.slug)}`
        );
      } catch (e) {
        return failed('claim_site', e);
      }
    }
  );
}
