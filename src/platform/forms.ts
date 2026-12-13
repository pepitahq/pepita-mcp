/** Form submissions as the read endpoint sends them, and how the tools pick a source. */

/** Past this many matching records, `list_form_records` answers with the count
 *  and needs `confirm_large` to send the rows. A tool cannot prompt, so this is
 *  how it asks first. */
export const FORM_RECORDS_PAGE = 100;

/** How many collections the collection list can name. A list that comes back
 *  at exactly this many may be cut off, and the tool says so. */
export const FORM_COLLECTIONS_CAP = 100;

/** A submission. `createdAt` is epoch SECONDS; render it with `submittedAtIso`. */
export interface FormRecord {
  id: string;
  data: Record<string, unknown>;
  branch: string;
  createdAt: number;
}

/** A submission plus its confirmation-email state. */
export interface FormRecordWire extends FormRecord {
  emailEligible: boolean;
  emailOutcome: 'sent' | 'failed' | 'suppressed' | null;
  /** Past the account's allowance and not paid for yet: `data` is empty. */
  held?: boolean;
}

/** One source's rows out of a whole collection. An unknown source is an empty
 *  list, not an error: preview names belong to the site. */
export function filterByBranch<T extends { branch: string }>(records: T[], branch: string): T[] {
  return records.filter((r) => r.branch === branch);
}

/** The source the live site writes to. */
export const LIVE_BRANCH = 'main';

/** A stored timestamp as an ISO instant. `new Date(seconds)` would not fail, it
 *  would quietly land every submission in January 1970. */
export function submittedAtIso(createdAt: number): string {
  return new Date(createdAt * 1000).toISOString();
}

/**
 * Which source a request means: neither field → `editor` (the owner's own test
 * submissions), `live` → the live site, `preview` → that preview. Both at once
 * is an error rather than a silent winner.
 */
export function resolveFormBranch(o: { live?: boolean; preview?: string }): string {
  if (o.live && o.preview) throw new Error('live and preview cannot both be set');
  if (o.live) return LIVE_BRANCH;
  if (o.preview) return o.preview;
  return 'editor';
}
