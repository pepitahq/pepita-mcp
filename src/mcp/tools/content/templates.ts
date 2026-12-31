import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PepitaApi } from '../../../platform';
import { runDeleteContentTemplate, runListContentTemplates, runReadContentTemplate, runReadContentFile, runSaveContentTemplate, runWriteContentFile, runWriteContentTemplate } from '../../content-tools.js';
import { ok, failed } from '../result.js';

export function registerContentTemplateTools(server: McpServer, client: PepitaApi): void {
  // ── Dynamic content: templates (the SHAPE) ─────────────────────────────
  /**
   * LAYOUTS ride on the four template tools as one optional argument rather than
   * arriving as a second family of five.
   *
   * The reason is what the owner sees: their editor lists the default layout
   * BESIDE the named ones, as a peer, so two tool families would teach a model a
   * structure the product does not have. Omitting `layout` addresses the default
   * one, which is exactly what a page does by omitting the attribute.
   *
   * The word here is `layout` because that is the owner's word; the tag, the
   * column and the API path all still say `variant`, and a model writing the tag
   * has to spell it that way — so every description that mentions one mentions
   * the other.
   */
  const LAYOUT_ARG = z
    .string()
    .optional()
    .describe(
      'a layout: another shape for the same items, such as a card. Omit it for the default one. ' +
        'A page picks it with variant="…" on the <pepita-content> tag.'
    );

  /**
   * The two files a COLLECTION owns, named by the names they actually have —
   * which are also the names the owner sees in their editor, so a model and an
   * owner end up talking about the same thing. An enum rather than free text:
   * there are exactly two and a typo would otherwise become a 404 to explain.
   */
  const CONTENT_FILE_ARG = z
    .enum(['style.css', 'script.js'])
    .describe('style.css is the look, script.js the behaviour; both apply to every layout');

  server.registerTool(
    'list_content_templates',
    {
      title: 'List content collections',
      description:
        "List a site's content collections (a blog, a menu, testimonials) and their layouts. A " +
        'collection is one TEMPLATE plus the items that fill it. ' +
        'Docs: https://pepita.dev/developers/#list_content_templates',
      inputSchema: { slug: z.string() },
      annotations: { title: 'List content collections', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug }) => {
      try {
        return ok(await runListContentTemplates(client, slug));
      } catch (e) {
        return failed('list_content_templates', e);
      }
    }
  );

  server.registerTool(
    'read_content_template',
    {
      title: 'Read content template',
      description:
        "Read a collection's template: the HTML document for one item, with {{placeholder}} fields. " +
        'Read it BEFORE changing it or adding items. For the rules, call get_building_guide with topic ' +
        '"dynamic-content". ' +
        'Docs: https://pepita.dev/developers/#read_content_template',
      inputSchema: { slug: z.string(), name: z.string(), layout: LAYOUT_ARG },
      annotations: { title: 'Read content template', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, name, layout }) => {
      try {
        return ok(await runReadContentTemplate(client, slug, name, layout));
      } catch (e) {
        return failed('read_content_template', e);
      }
    }
  );

  server.registerTool(
    'write_content_template',
    {
      title: 'Write content template',
      description:
        "Create or replace a collection's template: the HTML for ONE item, with {{field}} placeholders " +
        'and data-each="group" repetition. Call get_building_guide with topic "dynamic-content" before ' +
        'the first one. For a NEW collection, call create_collection first. A new template is saved at ' +
        'once; changing an existing one waits for save_content_template. Keep its field names: renaming ' +
        'a field does not migrate existing items. To show the collection, write the <pepita-content ' +
        'mode="list" name="…"> tag into a page with write_site_file. ' +
        'Docs: https://pepita.dev/developers/#write_content_template',
      inputSchema: {
        slug: z.string(),
        name: z.string().describe('the collection tag, from create_collection or list_content_templates'),
        html: z.string().describe('the complete template document for ONE item'),
        layout: LAYOUT_ARG
      },
      // A new template or layout is saved at once, so public pages can change.
      annotations: { title: 'Write content template', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async (args) => {
      try {
        return ok(await runWriteContentTemplate(client, args));
      } catch (e) {
        return failed('write_content_template', e);
      }
    }
  );

  /**
   * A COLLECTION'S OWN FILES. Registered next to the template tools rather than
   * with them, because they are a different KIND of thing: a template is one
   * item's markup and these two apply to the whole collection, every layout of
   * it, once per page.
   */
  server.registerTool(
    'read_content_file',
    {
      title: 'Read a collection file',
      description:
        "Read a collection's style.css or script.js. Read before write_content_file, which REPLACES the " +
        'file. ' +
        'Docs: https://pepita.dev/developers/#read_content_file',
      inputSchema: { slug: z.string(), name: z.string(), file: CONTENT_FILE_ARG },
      annotations: { title: 'Read a collection file', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, name, file }) => {
      try {
        return ok(await runReadContentFile(client, slug, name, file));
      } catch (e) {
        return failed('read_content_file', e);
      }
    }
  );

  server.registerTool(
    'write_content_file',
    {
      title: 'Write a collection file',
      description:
        "Replace a collection's style.css or script.js. Its styles and scripts belong here: a <style> " +
        'or <script> in a template is DROPPED silently. The script runs ONCE per page, so loop over the ' +
        'items and read their values from data attributes. This changes the working copy, until ' +
        'save_content_template with NO layout. Empty text removes the file. ' +
        'Docs: https://pepita.dev/developers/#write_content_file',
      inputSchema: {
        slug: z.string(),
        name: z.string(),
        file: CONTENT_FILE_ARG,
        text: z.string()
      },
      annotations: { title: 'Write a collection file', readOnlyHint: false, destructiveHint: true, openWorldHint: false }
    },
    async ({ slug, name, file, text }) => {
      try {
        return ok(await runWriteContentFile(client, slug, name, file, text));
      } catch (e) {
        return failed('write_content_file', e);
      }
    }
  );

  server.registerTool(
    'save_content_template',
    {
      title: 'Save content template',
      description:
        "Make a collection's pending edits the version pages render. WITHOUT a layout it saves the " +
        'WHOLE collection: every layout, style.css and script.js. Prefer that, since they are edited ' +
        'together. This does NOT publish the site. ' +
        'Docs: https://pepita.dev/developers/#save_content_template',
      inputSchema: { slug: z.string(), name: z.string(), layout: LAYOUT_ARG },
      annotations: { title: 'Save content template', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async ({ slug, name, layout }) => {
      try {
        return ok(await runSaveContentTemplate(client, slug, name, layout));
      } catch (e) {
        return failed('save_content_template', e);
      }
    }
  );

  server.registerTool(
    'delete_content_template',
    {
      title: 'Delete content template',
      description:
        "Delete a collection's TEMPLATE and all its layouts. The items are KEPT, but pages stop showing " +
        'them until a template with the same name is written. With a LAYOUT, only that layout is ' +
        'deleted. Ask the owner first unless they clearly asked for it. ' +
        'Docs: https://pepita.dev/developers/#delete_content_template',
      inputSchema: { slug: z.string(), name: z.string(), layout: LAYOUT_ARG },
      annotations: { title: 'Delete content template', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async ({ slug, name, layout }) => {
      try {
        return ok(await runDeleteContentTemplate(client, slug, name, layout));
      } catch (e) {
        return failed('delete_content_template', e);
      }
    }
  );

  // ── Dynamic content: a record's IMAGES ─────────────────────────────────
}
