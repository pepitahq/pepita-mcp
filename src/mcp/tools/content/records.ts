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
        "Copy a picture from a public web address into a collection's images and get its pepita " +
        'address. An {{image:}} field accepts ONLY that address: write it into the item exactly as ' +
        'returned. For a file on this machine, use get_content_image_upload_url. ' +
        'Docs: https://pepita.dev/developers/#add_content_image',
      inputSchema: {
        slug: z.string(),
        name: z.string().describe('the content collection'),
        url: z
          .string()
          .describe('a public http(s) address, reachable without a login')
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
        "Get a short-lived address for uploading ONE picture file from this machine into a collection's " +
        "images. POST the raw bytes to it; the reply has the url for the item's image field. If you " +
        'cannot run commands, give the returned line to the user. For a web address, use ' +
        'add_content_image. ' +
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
        "List a collection's items, newest first, with each one's id and whether it is a draft or " +
        'published. ' +
        'Docs: https://pepita.dev/developers/#list_content_records',
      inputSchema: {
        slug: z.string(),
        name: z.string(),
        oldest: z
          .boolean()
          .optional()
          .describe("oldest first; the only way to reach the old items of a full collection")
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
        'Add items to a collection: an ARRAY, so many in one call. ALL of them are added or NONE. ' +
        "Keys are the template's field names, so call read_content_template first; unknown fields are " +
        'refused. "title" is always required. Values are strings; a repeating group is an array of ' +
        'rows. Items are created as DRAFTS, NOT on the live site until publish_content_record. ' +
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
        "Replace one item's data. `data` is the WHOLE item: anything left out is lost. A draft stays a " +
        'draft; a published item changes on the live site at once. ' +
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
        'Put one draft item on the live site, at once. ' +
        'Docs: https://pepita.dev/developers/#publish_content_record',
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
        'Take one item off the live site, at once. It is kept as a draft. ' +
        'Docs: https://pepita.dev/developers/#unpublish_content_record',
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
        'Permanently delete one item. It leaves the site at once. Ask the owner first unless they ' +
        'clearly asked for it. ' +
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
