import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { NAME_RULE, PepitaHttpError, validateName, type PepitaApi } from '../../platform';
import { ok, fail, refused, type ToolResult } from './result.js';

/**
 * NAME AND TAG. A site, a
 * form and a collection each have a TAG that never changes — the slug, the
 * `_form` value, the `<pepita-content name>` value — and a NAME people read,
 * which can. These tools are the only way this surface makes a new form or
 * collection tag, and the only way it changes a name. No tool here, or
 * anywhere, takes a new tag for something that exists.
 */

/**
 * How every list in this package prints one thing: its tag first, because the
 * tag is what the other tools take, then its name when it says something the
 * tag does not. An older server sends no name, and then the tag IS the name.
 */
export function nameAndTag(tag: string, name?: string | null): string {
  return name && name !== tag ? `${tag} ("${name}")` : tag;
}

const NAME_ARG = z.string().describe(`what people read — any language or script. ${NAME_RULE}`);

/** The server's refusals, as sentences a model can act on. A role refusal
 *  (`permission_denied`) names what the role doesn't allow. A 403 without that
 *  code is an error too, never a success, so the refusal is never hidden from
 *  the model. */
function refusal(tool: string, e: unknown, noAccess: string, notFound?: string, action?: string): ToolResult {
  const denied = refused(tool, e, action);
  if (denied) return denied;
  if (e instanceof PepitaHttpError) {
    if (e.status === 403) return fail(`${tool} failed: ${noAccess}`);
    if (e.status === 404 && notFound) return fail(`${tool} failed: ${notFound}`);
    if (e.status === 400) return fail(`${tool} failed: ${NAME_RULE}`);
  }
  return fail(`${tool} failed: ${(e as Error).message}`);
}

export function registerNamingTools(server: McpServer, client: PepitaApi): void {
  const NO_ACCESS =
    "pepita refused this for your account on this site. Ask an Owner or Admin of the site's workspace to check your access.";

  server.registerTool(
    'create_form',
    {
      title: 'Create form',
      description:
        'Start a NEW form on a pepita site: give it a name and get back its TAG, the value of the ' +
        "form's hidden _form field. Call this before writing a new form's markup, and use the tag " +
        'exactly as returned — never invent a _form value. Forms already on the site keep the ' +
        '_form value they have: changing it starts a new, empty form, so to rename a form use ' +
        'set_name. Call get_building_guide with topic "forms" for the markup. ' +
        'Docs: https://pepita.dev/developers/#create_form',
      inputSchema: { slug: z.string().describe('the site slug'), name: NAME_ARG },
      annotations: {
        title: 'Create form',
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false
      }
    },
    async ({ slug, name }) => {
      if (validateName(name) === null) return fail(`create_form failed: ${NAME_RULE}`);
      try {
        const r = await client.createCollection(slug, 'form', name);
        return ok(
          `Created the form "${r.name}" with the tag ${r.tag}.\n` +
            `Put the tag in the form's hidden field: <input type="hidden" name="_form" value="${r.tag}">\n` +
            'The tag never changes. To rename the form later, use set_name with this tag.'
        );
      } catch (e) {
        return refusal('create_form', e, NO_ACCESS);
      }
    }
  );

  server.registerTool(
    'create_collection',
    {
      title: 'Create collection',
      description:
        'Start a NEW content collection on a pepita site (a blog, a menu, testimonials): give it a ' +
        'name and get back its TAG. The tag is what a page writes in <pepita-content name="…">, the ' +
        "URL folder of the collection's item pages, and the name to pass to " +
        'write_content_template — call that next to give the collection its template. Collections ' +
        'already on the site keep their tag: changing a name="…" value points the page at a new, ' +
        'empty collection, so to rename one use set_name. ' +
        'Docs: https://pepita.dev/developers/#create_collection',
      inputSchema: { slug: z.string().describe('the site slug'), name: NAME_ARG },
      annotations: {
        title: 'Create collection',
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false
      }
    },
    async ({ slug, name }) => {
      if (validateName(name) === null) return fail(`create_collection failed: ${NAME_RULE}`);
      try {
        const r = await client.createCollection(slug, 'content', name);
        return ok(
          `Created the collection "${r.name}" with the tag ${r.tag}.\n` +
            `Next: write_content_template with name "${r.tag}" to give it a template, then place it ` +
            `in a page with <pepita-content mode="list" name="${r.tag}"></pepita-content>. ` +
            `Its item pages live under /${r.tag}/.\n` +
            'The tag never changes. To rename the collection later, use set_name with this tag.'
        );
      } catch (e) {
        return refusal('create_collection', e, NO_ACCESS);
      }
    }
  );

  server.registerTool(
    'set_name',
    {
      title: 'Set name',
      description:
        'Rename a pepita site, form or collection. Without a tag it renames the SITE; ' +
        'with a tag it renames the form or collection that has it (the _form value or the ' +
        '<pepita-content name> value). Only the NAME people read changes: the tag, the address, ' +
        'the markup, the stored entries and items, and every URL stay exactly as they are, so a ' +
        'rename never breaks the site. This is the way to rename — never edit an existing _form ' +
        'or name="…" value. Docs: https://pepita.dev/developers/#set_name',
      inputSchema: {
        slug: z.string().describe('the site slug'),
        tag: z
          .string()
          .optional()
          .describe('the form or collection tag; omit it to rename the site itself'),
        name: NAME_ARG
      },
      annotations: {
        title: 'Set name',
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true
      }
    },
    async ({ slug, tag, name }) => {
      if (validateName(name) === null) return fail(`set_name failed: ${NAME_RULE}`);
      try {
        if (!tag) {
          const r = await client.renameSite(slug, name);
          return ok(`The site is now called "${r.name}". Its address and slug (${r.slug}) are unchanged.`);
        }
        const r = await client.renameCollection(slug, tag, name);
        return ok(
          `${r.tag} is now called "${r.name}". Its tag, markup, entries and URLs are unchanged.`
        );
      } catch (e) {
        return tag
          ? refusal(
              'set_name',
              e,
              NO_ACCESS,
              `this site has no form or collection with the tag "${tag}". ` +
                'get_form_records_count and list_content_templates show the tags it has.',
              'renaming forms and collections'
            )
          : refusal('set_name', e, NO_ACCESS, undefined, 'renaming the website');
      }
    }
  );
}
