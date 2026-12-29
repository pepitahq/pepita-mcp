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
      'a layout name — a second shape for the same items (a card where the default is a full ' +
        'article). Omit it for the default layout, which is the template itself. A page picks one ' +
        'with variant="…" on the <pepita-content> tag.'
    );

  /**
   * The two files a COLLECTION owns, named by the names they actually have —
   * which are also the names the owner sees in their editor, so a model and an
   * owner end up talking about the same thing. An enum rather than free text:
   * there are exactly two and a typo would otherwise become a 404 to explain.
   */
  const CONTENT_FILE_ARG = z
    .enum(['style.css', 'script.js'])
    .describe(
      "which of the collection's own two files — style.css is how it looks, script.js is how it " +
        'behaves. One of each per collection, applying to every layout it has.'
    );

  server.registerTool(
    'list_content_templates',
    {
      title: 'List content collections',
      description:
        "List a site's content collections. A collection is repeating structured content — blog " +
        'posts, team members, products, testimonials — a TEMPLATE describing ONE item plus the ' +
        'items filling it. The template name is how a page asks for the collection, so it is the ' +
        "collection's name too. Docs: https://pepita.dev/developers/#list_content_templates",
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
        'Read one content template — the COMPLETE HTML document for a single item, with ' +
        '{{placeholder}} fields. Read it BEFORE changing it or adding items, so you keep what ' +
        'should not change and know which fields the template actually names. For the authoring ' +
        'rules call get_building_guide with topic "dynamic-content". A collection can have several ' +
        'LAYOUTS — pass one to read that shape instead of the default. ' +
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
        "Create or replace a content collection's template — the HTML for ONE item, with " +
        '{{field}} placeholders and data-each="group" repetition. The name is the collection\'s TAG, ' +
        'what a page asks for. For a NEW collection, call create_collection first and pass the tag ' +
        'it returns; never change an existing collection\'s tag (set_name renames it). A brand-new ' +
        'template is saved as it is created; changing one that already exists writes the working copy only, until ' +
        'save_content_template. Templates are UNVERSIONED — renaming or removing a field does not ' +
        'migrate items already written, so read_content_template first and keep the field names it ' +
        'uses. Placing the collection in a page is a SEPARATE step: write the ' +
        '<pepita-content mode="list" name="…"> tag with write_site_file. Pass a LAYOUT to give the ' +
        'same collection a second shape — a card for a list page where the default is a full ' +
        'article — and a page picks it with variant="…". Call get_building_guide ' +
        'with topic "dynamic-content" before your first template on a site. ' +
        'Docs: https://pepita.dev/developers/#write_content_template',
      inputSchema: {
        slug: z.string(),
        name: z.string().describe('the collection tag, from create_collection or list_content_templates'),
        html: z.string().describe('the complete template document for ONE item'),
        layout: LAYOUT_ARG
      },
      annotations: { title: 'Write content template', readOnlyHint: false, destructiveHint: true, openWorldHint: false }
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
        "A content collection's own style.css or script.js — one of each per collection, " +
        'applying to every layout it has. Read before you write if you mean to keep what is ' +
        'there: writing REPLACES the file outright. A collection that has no such file says so, ' +
        'which is an ordinary answer and not an error. ' +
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
        "Replace a content collection's style.css or script.js. This is where a collection's " +
        'LOOK and BEHAVIOUR live — a <style> or <script> written inside a content template is ' +
        'DROPPED silently, because a template is stamped once per item and would repeat the ' +
        'rules and re-run the script for every one. There is one of each per collection, not per ' +
        'layout. This changes the WORKING copy: call save_content_template with NO layout to ' +
        'promote the whole collection at once. Write the script as if it runs ONCE for the whole ' +
        'page — loop over the items, ' +
        'and get per-item values from data attributes you put in the template. Empty text ' +
        'removes the file. ' +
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
        "Make a content collection's current edits the version the site's pages render. " +
        'WITHOUT a layout it promotes the WHOLE collection — every layout AND its style.css and ' +
        'script.js — which is what a collection needs, because its parts are edited together and ' +
        'promoting them one at a time leaves the live site rendering a layout against a ' +
        'stylesheet that does not match it. WITH a layout it promotes just that one. Call it when ' +
        'the user asks for the change to go live or take effect — the same turn as the edit is ' +
        'fine if they asked for both. This does NOT put the site live. Nothing pending is ' +
        'reported as a normal outcome, not a failure. ' +
        'Docs: https://pepita.dev/developers/#save_content_template',
      inputSchema: { slug: z.string(), name: z.string(), layout: LAYOUT_ARG },
      annotations: { title: 'Save content template', readOnlyHint: false, destructiveHint: false, openWorldHint: true }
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
        "Delete a content collection's TEMPLATE. The collection's items are KEPT — writing a " +
        'template with the same name again brings them back — so this removes the SHAPE, not the ' +
        'content. Every <pepita-content> tag naming it falls back to whatever static markup sits ' +
        'inside the tag. With a LAYOUT it removes only that shape and leaves the collection, its ' +
        'items and its other layouts alone; WITHOUT one it removes the template and every layout ' +
        'with it, since the default layout IS the template. Ask the owner first unless they asked ' +
        'for it in as many words. ' +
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
