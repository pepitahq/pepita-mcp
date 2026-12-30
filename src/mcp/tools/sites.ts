import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  siteEditorUrl,
  siteLiveUrl,
  type PepitaApi,
  type WorkspaceRef
} from '../../platform';
import { ok, fail, failed } from './result.js';
import { onboardingNote } from '../onboarding.js';
import { nameAndTag } from './naming.js';

/**
 * The workspace `create_site` was asked for, by id or by its exact name (any
 * case), among those the account may create websites in. A miss names the
 * choices, so the model can ask the owner.
 */
export function resolveWorkspace(asked: string, workspaces: WorkspaceRef[]): { id: string } | { error: string } {
  const creatable = workspaces.filter((w) => w.can.createSite);
  const hit =
    creatable.find((w) => w.id === asked) ??
    creatable.find((w) => w.name.trim().toLowerCase() === asked.trim().toLowerCase());
  if (hit) return { id: hit.id };
  const names = creatable.map((w) => `"${w.name}"`).join(', ');
  return { error: names ? `No workspace "${asked}" you can create websites in. Yours: ${names}.` : 'You have no workspace you can create websites in.' };
}

export function registerSiteTools(server: McpServer, client: PepitaApi): void {
  server.registerTool(
    'list_sites',
    {
      title: 'List sites',
      description:
        "List the user's pepita websites: name, slug, live URL and workspace. Call this first; the " +
        'other tools need the slug, which never changes. ' +
        'Docs: https://pepita.dev/developers/#list_sites',
      inputSchema: {},
      annotations: { title: 'List sites', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async () => {
      try {
        // The onboarding note is absent for everyone outside the rollout and
        // from an older server, and then the text is the plain list.
        const { sites, onboarding } = await client.listSitesWithOnboarding();
        const note = onboardingNote(onboarding);
        if (sites.length === 0) return ok('No sites yet.' + note);
        return ok(
          sites
            .map(
              (s) =>
                `${nameAndTag(s.slug, s.name)}\n  live: ${siteLiveUrl(s.slug)}` +
                (s.workspace ? `\n  workspace: "${s.workspace.name}"` : '')
            )
            .join('\n') + note
        );
      } catch (e) {
        return failed('list_sites', e);
      }
    }
  );

  server.registerTool(
    'create_site',
    {
      title: 'Create site',
      description:
        'Create a NEW pepita website. It is live at once at its pepita.page address with starter ' +
        'content. The slug (the address) is made from the name once and never changes; set_name changes ' +
        'the name later. Without `workspace`, the site goes into the only one it can; if that is ' +
        'ambiguous the call fails naming them, so ask the owner which. Websites themselves cost ' +
        'nothing, but an account may have only so many. At the limit the call fails with a message ' +
        'about Settings → Billing: pass it on in plain words, do not retry, and never name a price. ' +
        'Before sign-in it makes one temporary draft, not live: pass on what its answer says. ' +
        'Docs: https://pepita.dev/developers/#create_site',
      inputSchema: {
        name: z
          .string()
          .describe(
            'the site name, kept as typed, in any script. The address uses its Latin letters and digits; ' +
              'a name with none gets a generic one. For a readable address, create it with a Latin ' +
              'transliteration, then set_name.'
          ),
        allow_embedding: z
          .boolean()
          .optional()
          .describe('let other websites embed this site (default false)'),
        block_ai_crawlers: z
          .boolean()
          .optional()
          .describe('ask AI crawlers to stay away (default false)'),
        workspace: z
          .string()
          .optional()
          .describe('the workspace to create it in: its exact name as list_sites shows it, or its id')
      },
      annotations: { title: 'Create site', readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    },
    async ({ name, allow_embedding, block_ai_crawlers, workspace }) => {
      try {
        let workspaceId: string | undefined;
        if (workspace) {
          const resolved = resolveWorkspace(workspace, await client.listWorkspaces());
          if ('error' in resolved) return fail(`create_site: ${resolved.error}`);
          workspaceId = resolved.id;
        }
        const r = await client.createSite(name, {
          embeddable: allow_embedding === true,
          aiVisible: block_ai_crawlers !== true,
          workspaceId
        });
        return ok(
          `Created "${r.name ?? name}" — slug ${r.slug} → ${r.liveUrl}` +
            (r.workspace ? ` in the workspace "${r.workspace.name}"` : '') +
            '\n' +
            'It is already live with starter content. Next: write_site_file to edit it, then ' +
            'publish_site — or create_preview for a shareable draft link.' +
            // Tell the owner, with the link: switching plans happens only in the browser.
            (r.billingNote ? `\n\nTell the owner: ${r.billingNote}` : '')
        );
      } catch (e) {
        return failed('create_site', e);
      }
    }
  );

  server.registerTool(
    'get_site_status',
    {
      title: 'Get site status',
      description:
        'What a pepita site has and what is pending: counts and names of its files, collections, forms, ' +
        "email templates and previews. CALL IT FIRST when you start on a site, so you don't treat an " +
        'existing form or collection as absent. ' +
        'Docs: https://pepita.dev/developers/#get_site_status',
      inputSchema: { slug: z.string().describe('the site slug') },
      annotations: { title: 'Get site status', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug }) => {
      try {
        /**
         * ⛔ ONE AGGREGATE READ, not the whole site. `getTree` carries every
         * file's CONTENT — so printing "3 changed" from it on a forty-file site
         * would move the entire site across the wire to count to three.
         */
        const o = await client.siteOverview(slug);
        const ago = (t: number | null): string => {
          if (!t) return 'never';
          const mins = Math.round((Date.now() / 1000 - t) / 60);
          if (mins < 60) return `${mins} min ago`;
          const hrs = Math.round(mins / 60);
          return hrs < 48 ? `${hrs} h ago` : `${Math.round(hrs / 24)} days ago`;
        };
        const day = (t: number): string => new Date(t * 1000).toISOString().slice(0, 10);
        // ⛔ NAMED, NEVER SILENT. Each list is capped server-side, and a capped
        // list with nothing said about it is how a model concludes a site has 25
        // collections when it has 200 — the exact "what I was not shown is absent"
        // failure this whole tool exists to prevent.
        // ⛔ AN ABSENT TOTAL IS NOT ZERO. `pepita-mcp` and `pepita-app` are two
        // workers with two deploys, and an older app sends no `totals` — a
        // connector newer than the server it talks to reads undefined here. Saying nothing is right;
        // throwing would take the WHOLE status down rather than omit a suffix,
        // which is `layoutNames`' lesson verbatim.
        const more = (shown: number, total: number | undefined): string =>
          total !== undefined && total > shown ? ` (+${total - shown} more)` : '';

        const lines = [
          `Site: ${nameAndTag(o.slug ?? slug, o.name)}  ·  created ${day(o.createdAt)}`,
          `live: ${siteLiveUrl(slug)}`,
          `Files: ${o.files.total}  ·  pending: ${o.files.changed} changed, ${o.files.deleted} deleted  ·  last edited ${ago(o.files.lastEditedAt)}`
        ];

        // Each platform feature reports itself ONLY when the site has it — an
        // overview listing six "(none)" rows buries the two lines that matter.
        if (o.content.length) {
          lines.push(
            'Content: ' +
              o.content
                .map((c) => `${c.name} — ${c.items} item${c.items === 1 ? '' : 's'}` +
                  (c.drafts ? `, ${c.drafts} still DRAFT` : ''))
                .join('; ') +
              more(o.content.length, o.totals?.content)
          );
        }
        if (o.contentTemplates.length) {
          lines.push(
            'Content templates: ' +
              o.contentTemplates.map((t) => `${t.name} (${t.layouts} layout${t.layouts === 1 ? '' : 's'})`).join(', ') +
              more(o.contentTemplates.length, o.totals?.contentTemplates)
          );
        }
        if (o.forms.length) {
          lines.push(
            'Forms: ' +
              o.forms.map((f) => `${f.name} — ${f.records} submission${f.records === 1 ? '' : 's'}`).join('; ') +
              more(o.forms.length, o.totals?.forms)
          );
        }
        if (o.emailTemplates.length) {
          lines.push(
            `Email templates: ${o.emailTemplates.join(', ')}` +
              more(o.emailTemplates.length, o.totals?.emailTemplates)
          );
        }
        if (o.videos) lines.push(`Videos: ${o.videos}`);
        lines.push(`Look at it: ${siteEditorUrl(slug)}  ·  add ?page=/some/address to open on one page`);
        if (o.previews.length) {
          lines.push(
            'Preview links: ' +
              o.previews.map((p) => `${p.name} (${day(p.createdAt)})`).join(', ') +
              more(o.previews.length, o.totals?.previews)
          );
        }
        return ok(lines.join('\n'));
      } catch (e) {
        return failed('get_site_status', e);
      }
    }
  );
}
