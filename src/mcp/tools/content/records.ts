import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PepitaApi } from '../../../platform';
import { runAddContentRecords, runDeleteContentRecord, runSetContentRecordLive, runAddContentImage, runContentImageUploadUrl, runListContentRecords, runUpdateContentRecord } from '../../content-tools.js';
import { ok, failed } from '../result.js';

export function registerContentRecordTools(server: McpServer, client: PepitaApi): void {
  /**
   * TWO TOOLS, and neither is a fallback for the other — they exist because the
   * CALLERS differ in what they hold.
   *
   * An `{{image:}}` field accepts only an address pepita minted, so a picture has
   * to get INTO pepita first, and a model cannot carry bytes: it sees an image in
   * its context and never holds one as text, while MCP has no channel from a
   * client's attachment to a server. So a model with a LINK passes the link and
   * pepita fetches it; a model with a SHELL and a local file gets an upload ticket
   * its shell can POST to. A chat client has no shell, and a shell has no public
   * URL for a file on its own disk.
   */
  server.registerTool(
    'add_content_image',
    {
      title: 'Add a picture from a URL',
      description:
        "Fetch a picture from a public web address into a content collection's images and get " +
        'back the pepita address for it. An {{image:}} field in a content template accepts ONLY ' +
        'that address, so this is how a picture gets into a record: call this first, then write ' +
        "the returned url as the field's value, verbatim. Use it when the owner gives you a link " +
        'to a picture, or when importing content whose images are already on the web. It stores ' +
        'the picture only — the record is still yours to write. If the owner has the file on ' +
        'their own machine instead, use get_content_image_upload_url. ' +
        'Docs: https://pepita.dev/developers/#add_content_image',
      inputSchema: {
        slug: z.string(),
        name: z.string().describe('the content collection'),
        url: z
          .string()
          .describe(
            'a public http(s) address of the picture. It has to be reachable from the open web — ' +
              'a link behind a login, or one on a private network, cannot be fetched.'
          )
      },
      annotations: {
        title: 'Add a picture from a URL',
        readOnlyHint: false,
        destructiveHint: false,
        // It fetches an address nobody at pepita chose.
        openWorldHint: true
      }
    },
    async (args) => {
      try {
        return ok(await runAddContentImage(client, args));
      } catch (e) {
        return failed('add_content_image', e);
      }
    }
  );

  server.registerTool(
    'get_content_image_upload_url',
    {
      title: 'Get a picture upload link',
      description:
        'Get a short-lived address that accepts ONE picture file uploaded straight from this ' +
        "machine, for a content collection's images. Use it when the picture is a FILE you can " +
        'reach — on disk, or one you can run a command to send — rather than a public web ' +
        'address; for a link, use add_content_image instead. The address needs no other ' +
        'credential and expires in minutes; POST the raw bytes to it and the reply carries the ' +
        "pepita url to write into the record's image field. If you cannot run commands, hand the " +
        'returned line to the person you are working with. ' +
        'Docs: https://pepita.dev/developers/#get_content_image_upload_url',
      inputSchema: { slug: z.string(), name: z.string().describe('the content collection') },
      annotations: {
        title: 'Get a picture upload link',
        // It MINTS a credential — nothing is stored, but this is not a read.
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false
      }
    },
    async ({ slug, name }) => {
      try {
        return ok(await runContentImageUploadUrl(client, { slug, name }));
      } catch (e) {
        return failed('get_content_image_upload_url', e);
      }
    }
  );

  // ── Dynamic content: records (the ITEMS) ───────────────────────────────
  server.registerTool(
    'list_content_records',
    {
      title: 'List content items',
      description:
        "One collection's items, newest first — the same order a page renders them in. Read this " +
        'before editing or deleting an item: an item is addressed by its id, and the ids only come ' +
        'from here. Pass oldest true to list from the other end, which is the only way to reach ' +
        'the old items in a collection that has hit its limit. ' +
        'Docs: https://pepita.dev/developers/#list_content_records',
      inputSchema: {
        slug: z.string(),
        name: z.string(),
        oldest: z
          .boolean()
          .optional()
          .describe("list oldest first instead of newest — how to reach a full collection's far end")
      },
      annotations: { title: 'List content items', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async (args) => {
      try {
        return ok(await runListContentRecords(client, args));
      } catch (e) {
        return failed('list_content_records', e);
      }
    }
  );

  server.registerTool(
    'add_content_records',
    {
      title: 'Add content items',
      description:
        'Add items to a collection — an ARRAY, so many in one call. Each item is a JSON object ' +
        'whose keys are the field names the TEMPLATE names: call read_content_template first, ' +
        'because a field the template does not name is refused rather than stored. ONE field is ' +
        'always required: "title", whether or not the template writes {{title}} — it is what the ' +
        "item's web address is made from. Every value is a string; a repeating group's value is " +
        'an array of string-only row objects. ALL of them land or NONE do, and a refusal names ' +
        'every bad item by its position, so there is nothing to resume from. Items are created ' +
        'as DRAFTS: visible in the editor and on preview links, and NOT on the live site until ' +
        'publish_content_record is called for them. ' +
        'Docs: https://pepita.dev/developers/#add_content_records',
      inputSchema: {
        slug: z.string(),
        name: z.string(),
        records: z
          .array(z.record(z.string(), z.unknown()))
          .describe('the items, each keyed by the template\'s field names; "title" is required')
      },
      annotations: { title: 'Add content items', readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    async (args) => {
      try {
        return ok(await runAddContentRecords(client, args));
      } catch (e) {
        return failed('add_content_records', e);
      }
    }
  );

  server.registerTool(
    'update_content_record',
    {
      title: 'Update content item',
      description:
        "Replace one existing item's data. `data` is the WHOLE item, not a patch — anything you " +
        'leave out is gone from it. Get the id from list_content_records. Editing never ' +
        'publishes or unpublishes an item: a draft stays a draft, and a published item stays ' +
        'published with its new text live at once. ' +
        'Docs: https://pepita.dev/developers/#update_content_record',
      inputSchema: {
        slug: z.string(),
        name: z.string(),
        id: z.string().describe('the item id from list_content_records'),
        data: z.record(z.string(), z.unknown()).describe("the item's full replacement data")
      },
      annotations: { title: 'Update content item', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async (args) => {
      try {
        return ok(await runUpdateContentRecord(client, args));
      } catch (e) {
        return failed('update_content_record', e);
      }
    }
  );

  server.registerTool(
    'publish_content_record',
    {
      title: 'Publish content item',
      description:
        'Put one item on the live site. New items are DRAFTS — they show in the owner\'s editor ' +
        'and on preview links, and are not on the published site until this is called. Takes ' +
        'effect immediately. Get the id from list_content_records, which reports each item\'s ' +
        'state. Docs: https://pepita.dev/developers/#publish_content_record',
      inputSchema: {
        slug: z.string(),
        name: z.string(),
        id: z.string().describe('the item id from list_content_records')
      },
      annotations: { title: 'Publish content item', readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    },
    async (args) => {
      try {
        return ok(await runSetContentRecordLive(client, args, true));
      } catch (e) {
        return failed('publish_content_record', e);
      }
    }
  );

  server.registerTool(
    'unpublish_content_record',
    {
      title: 'Unpublish content item',
      description:
        'Take one item off the live site, keeping it as a draft the owner can still see and edit. ' +
        'Takes effect immediately. Nothing is deleted — delete_content_record is the one that ' +
        'cannot be undone. Docs: https://pepita.dev/developers/#unpublish_content_record',
      inputSchema: {
        slug: z.string(),
        name: z.string(),
        id: z.string().describe('the item id from list_content_records')
      },
      annotations: { title: 'Unpublish content item', readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    },
    async (args) => {
      try {
        return ok(await runSetContentRecordLive(client, args, false));
      } catch (e) {
        return failed('unpublish_content_record', e);
      }
    }
  );

  server.registerTool(
    'delete_content_record',
    {
      title: 'Delete content item',
      description:
        'Remove one item from a collection. It disappears from the site immediately and cannot ' +
        'be recovered. Get the id from list_content_records, and ask the owner first unless they ' +
        'asked for it in as many words. ' +
        'Docs: https://pepita.dev/developers/#delete_content_record',
      inputSchema: {
        slug: z.string(),
        name: z.string(),
        id: z.string().describe('the item id from list_content_records')
      },
      annotations: { title: 'Delete content item', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async (args) => {
      try {
        return ok(await runDeleteContentRecord(client, args));
      } catch (e) {
        return failed('delete_content_record', e);
      }
    }
  );
}
