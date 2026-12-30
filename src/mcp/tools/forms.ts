import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  FORM_RECORDS_PAGE,
  type PepitaApi
} from '../../platform';
import { runGetFormExportUrl, runGetFormRecords, runGetFormRecordsCount } from '../form-tools.js';
import { ok, failed } from './result.js';

export function registerFormTools(server: McpServer, client: PepitaApi): void {
  server.registerTool(
    'get_form_records_count',
    {
      title: 'Count form submissions',
      description:
        'List the forms that have submissions, with how many each holds. Counts cover every source ' +
        'combined (live site, editor preview, preview links), while list_form_records reads one source, ' +
        'so the numbers can differ. ' +
        'Docs: https://pepita.dev/developers/#get_form_records_count',
      inputSchema: { slug: z.string() },
      annotations: { title: 'Count form submissions', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug }) => {
      try {
        return ok(await runGetFormRecordsCount(client, slug));
      } catch (e) {
        return failed('get_form_records_count', e);
      }
    }
  );

  server.registerTool(
    'list_form_records',
    {
      title: 'Read form submissions',
      description:
        "Read a form's submissions, newest first. By default it reads test submissions from the editor " +
        'preview: pass live for the real ones, or preview for one preview link. If more than ' +
        `${FORM_RECORDS_PAGE} match, it returns only the COUNT: ask the user before calling again with ` +
        'confirm_large. For a file, use get_form_export_url. ' +
        'Docs: https://pepita.dev/developers/#list_form_records',
      inputSchema: {
        slug: z.string(),
        form_name: z.string(),
        live: z.boolean().optional().describe("read the published site's submissions"),
        preview: z.string().optional().describe("read one preview link's submissions, by its name"),
        confirm_large: z
          .boolean()
          .optional()
          .describe(`return all records even if there are more than ${FORM_RECORDS_PAGE} — only after asking the user`)
      },
      annotations: { title: 'Read form submissions', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async (args) => {
      try {
        return ok(await runGetFormRecords(client, args));
      } catch (e) {
        return failed('list_form_records', e);
      }
    }
  );

  server.registerTool(
    'get_form_export_url',
    {
      title: 'Download form submissions',
      description:
        "Get a link to download a form's submissions as xlsx, csv or json. Give the user the link; it " +
        'expires in 15 minutes. By default it covers test submissions from the editor preview: pass ' +
        'live for the real ones, or preview for one preview link. A very large form may be cut off. To ' +
        'READ submissions yourself, use list_form_records. ' +
        'Docs: https://pepita.dev/developers/#get_form_export_url',
      inputSchema: {
        slug: z.string(),
        form_name: z.string(),
        format: z.enum(['xlsx', 'csv', 'json']).optional(),
        live: z.boolean().optional().describe("download the published site's submissions"),
        preview: z.string().optional().describe("download one preview link's submissions, by its name")
      },
      annotations: { title: 'Download form submissions', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, form_name, format, live, preview }) => {
      try {
        const { url, expiresAt } = await runGetFormExportUrl(
          client,
          slug,
          form_name,
          format ?? 'xlsx',
          { live, preview }
        );
        const mins = Math.max(1, Math.round((expiresAt - Date.now()) / 60_000));
        return ok(`${url}\n\nExpires in about ${mins} minute${mins === 1 ? '' : 's'}.`);
      } catch (e) {
        return failed('get_form_export_url', e);
      }
    }
  );
}
