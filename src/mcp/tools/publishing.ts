import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PepitaApi } from '../../platform';
import { ok, failed } from './result.js';

export function registerPublishingTools(server: McpServer, client: PepitaApi): void {
  server.registerTool(
    'publish_site',
    {
      title: 'Publish to live',
      description:
        'Publish a pepita site (deploy, ship, go live): make the current working copy the public live ' +
        'site. ' +
        'Docs: https://pepita.dev/developers/#publish_site',
      inputSchema: { slug: z.string() },
      annotations: { title: 'Publish to live', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async ({ slug }) => {
      try {
        const r = await client.publish(slug);
        return ok(`Published ${slug} to live → ${r.productionUrl}`);
      } catch (e) {
        return failed('publish_site', e);
      }
    }
  );

  server.registerTool(
    'create_preview',
    {
      title: 'Create preview link',
      description:
        'Create a NEW preview / share link of the current pepita site: a stable URL to send to anyone. ' +
        'The live site does not change. ' +
        'Docs: https://pepita.dev/developers/#create_preview',
      inputSchema: { slug: z.string() },
      annotations: { title: 'Create preview link', readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    },
    async ({ slug }) => {
      try {
        const p = await client.createPreview(slug);
        return ok(`Preview created → ${p.url}\nUpdate it later with update_preview (name: ${p.name}).`);
      } catch (e) {
        return failed('create_preview', e);
      }
    }
  );

  server.registerTool(
    'list_previews',
    {
      title: 'List previews',
      description:
        "List a pepita site's preview / share links (name and URL). " +
        'Docs: https://pepita.dev/developers/#list_previews',
      inputSchema: { slug: z.string() },
      annotations: { title: 'List previews', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug }) => {
      try {
        const previews = await client.listPreviews(slug);
        if (previews.length === 0) return ok('No previews.');
        return ok(previews.map((p) => `${p.name}  ${p.url}`).join('\n'));
      } catch (e) {
        return failed('list_previews', e);
      }
    }
  );

  server.registerTool(
    'update_preview',
    {
      title: 'Update preview link',
      description:
        'Put the current pepita site on an EXISTING preview link. The URL stays the same. ' +
        'Docs: https://pepita.dev/developers/#update_preview',
      inputSchema: {
        slug: z.string(),
        name: z.string().describe('the preview name from list_previews')
      },
      annotations: {
        title: 'Update preview link',
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
        idempotentHint: true
      }
    },
    async ({ slug, name }) => {
      try {
        const p = await client.updatePreview(slug, name);
        return ok(`Updated preview ${p.name} → ${p.url} (now shows the current site).`);
      } catch (e) {
        return failed('update_preview', e);
      }
    }
  );

  server.registerTool(
    'delete_preview',
    {
      title: 'Delete preview link',
      description:
        'Stop serving a preview link. The version stays restorable from History. ' +
        'Docs: https://pepita.dev/developers/#delete_preview',
      inputSchema: { slug: z.string(), name: z.string() },
      annotations: { title: 'Delete preview link', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async ({ slug, name }) => {
      try {
        await client.deletePreview(slug, name);
        return ok(`Preview ${name} deleted — the link no longer serves (restorable from History).`);
      } catch (e) {
        return failed('delete_preview', e);
      }
    }
  );
}
