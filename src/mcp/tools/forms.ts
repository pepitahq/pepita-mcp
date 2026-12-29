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
        'Every form on a pepita site that has received a submission, with how many it holds. ' +
        'Call this before list_form_records to see what exists and how big it is. Each count covers ' +
        'every source combined — the published site, the editor preview and every preview link — ' +
        "while list_form_records reads one source and defaults to the editor preview's test " +
        'submissions, so a form can report a large count here and no records there. ' +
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
        "Read what visitors submitted through one of a site's forms, newest first. " +
        'Addressed by the form name (its _form value). By default this reads the submissions made from the ' +
        "editor preview — the founder's own tests. Pass live for the real ones from the published site, or " +
        'preview with a preview name for that link. ' +
        `If more than ${FORM_RECORDS_PAGE} records match, this returns only the COUNT: ask the user whether ` +
        'they want them all, then call again with confirm_large true. If they would rather have a file, use ' +
        'get_form_export_url. A form holds at most 1000 entries in total. ' +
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
        "A time-limited link to download one form's submissions as xlsx, csv or json. " +
        'Returns a URL, not the file: the file is binary and would be unreadable here. ' +
        'Give the user the link — it expires in 15 minutes. ' +
        'By default this covers the submissions made from the editor preview — the ' +
        "founder's own tests — same as list_form_records. Pass live for the real ones " +
        'from the published site, or preview with a preview name for that link. ' +
        'A very large collection may be capped, so the file can be partial. json is the ' +
        'one format that always works, even for a collection list_form_records refuses ' +
        'as too wide. Use list_form_records instead when you need to READ the ' +
        'submissions rather than hand someone a file. ' +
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
