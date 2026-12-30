/**
 * Form-record tool HANDLERS — pure functions over PepitaApi, exported so tests
 * can drive them without an McpServer. `tools.ts` wires them.
 *
 * Records go out unmasked: the owner is reading their own post with their own
 * tool, and a masked submission cannot answer the only question anyone asks of
 * it — who wrote in, and what did they say.
 */
import {
  FORM_COLLECTIONS_CAP,
  FORM_RECORDS_PAGE,
  filterByBranch,
  resolveFormBranch,
  submittedAtIso,
  type PepitaApi
} from '../platform';
import { nameAndTag } from './tools/naming.js';

export interface GetFormRecordsArgs {
  slug: string;
  form_name: string;
  live?: boolean;
  preview?: string;
  /** Set only after the user has agreed to see a large set. Above
   *  FORM_RECORDS_PAGE this tool answers with the COUNT instead of the records —
   *  a tool cannot prompt, so the model relays the question and calls again with
   *  this flag. */
  confirm_large?: boolean;
}

export async function runGetFormRecordsCount(client: PepitaApi, slug: string): Promise<string> {
  const cols = await client.listFormCollections(slug);
  if (cols.length === 0)
    return 'No form submissions yet. A form starts collecting the first time someone submits it.';
  // The tag is what list_form_records takes; the name is what the owner calls it.
  const lines = cols.map((c) => `${nameAndTag(c.name, c.displayName)} — ${c.count} record${c.count === 1 ? '' : 's'}`);
  // These counts are cross-source and list_form_records is not, so the two tools
  // contradict each other unless this says so: a form with 40 published
  // submissions and no test ones reads "40 records" here and "no records" there.
  lines.push(
    '',
    'Each count covers every source combined — the published site, the editor preview and every ' +
      "preview link. list_form_records reads ONE source, and defaults to the editor preview's own " +
      'test submissions, so pass live to read the published ones.'
  );
  if (cols.length === FORM_COLLECTIONS_CAP)
    lines.push(
      `Exactly ${FORM_COLLECTIONS_CAP} forms came back, which is the maximum — the site may have ` +
        'more that are not listed here.'
    );
  return lines.join('\n');
}

/** This source's records, out of the ONE response that carries every source.
 *
 *  No cursor, no page, no per-source total to reconcile: ingest caps a form at
 *  FORM_MAX_RECORDS records of FORM_MAX_RECORD_CHARS characters, so the endpoint
 *  hands over the whole collection and the source is a local filter. */
async function readSource(client: PepitaApi, slug: string, name: string, branch: string) {
  const { fields, records } = await client.getFormRecords(slug, name);
  return { fields, records: filterByBranch(records, branch) };
}

/** A time-limited spreadsheet export link for one form's submissions. Returns
 *  the raw `{url, expiresAt}` pair (not a formatted string, unlike the other
 *  runners here) so the tool handler in `tools.ts` can phrase the expiry —
 *  the runner itself stays a thin wrapper over the export-url endpoint.
 *
 *  Takes the SAME source-selection shape as `list_form_records` (`{live,
 *  preview}`) and resolves it through the same `resolveFormBranch` — the two
 *  tools describe one concept (which source's submissions) and must not
 *  disagree about its default or its vocabulary: a model that read one tool's
 *  description and used it on the other would get a different set of rows
 *  with no warning. */
export async function runGetFormExportUrl(
  client: PepitaApi,
  slug: string,
  name: string,
  format: 'xlsx' | 'csv' | 'json',
  source: { live?: boolean; preview?: string } = {}
): Promise<{ url: string; expiresAt: number }> {
  const branch = resolveFormBranch(source);
  return client.json<{ url: string; expiresAt: number }>(
    `/api/v1/sites/${encodeURIComponent(slug)}/data/form/${encodeURIComponent(name)}/export-url`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format, branch })
    }
  );
}

export async function runGetFormRecords(client: PepitaApi, a: GetFormRecordsArgs): Promise<string> {
  const branch = resolveFormBranch({ live: a.live, preview: a.preview });
  const { fields, records } = await readSource(client, a.slug, a.form_name, branch);
  const where = a.live ? 'the live site' : a.preview ? `preview "${a.preview}"` : 'the editor preview';

  if (records.length === 0) return `No records for "${a.form_name}" from ${where}.`;

  // Over the threshold, answer with the COUNT and stop. A tool result lands in
  // the model's context, so dumping several hundred submissions there is both
  // expensive and rarely what was asked for. A tool cannot prompt, so the model
  // relays the question and calls again with confirm_large. This is a context
  // guard, not a capability limit — the records are already fetched and here.
  if (records.length > FORM_RECORDS_PAGE && !a.confirm_large) {
    return (
      `${a.form_name} holds ${records.length} records from ${where}.\n\n` +
      `That is a lot to show at once. Ask the user whether they want all ` +
      `${records.length}, and if they do, call this tool again with confirm_large: true. ` +
      `If they would rather have a file, use get_form_export_url instead.`
    );
  }

  const head = [
    `${a.form_name} — ${records.length} record${records.length === 1 ? '' : 's'} from ${where}, newest first.`,
    `fields: ${fields.join(', ') || '(none)'}`
  ].join('\n');

  const body = records
    .map((r) => {
      const when = submittedAtIso(r.createdAt);
      // Not paid for yet: the owner sees it after a top-up. No price is named here.
      if (r.held) return `- ${when} · (waiting: past this month's form submissions; its owner can top up in Settings → Billing to see it)`;
      const pairs = fields
        .filter((f) => r.data[f] !== undefined && r.data[f] !== null && r.data[f] !== '')
        .map((f) => `${f}: ${typeof r.data[f] === 'string' ? r.data[f] : JSON.stringify(r.data[f])}`);
      return `- ${when} · ${pairs.join(' · ') || '(empty)'}`;
    })
    .join('\n');

  return `${head}\n\n${body}`;
}
