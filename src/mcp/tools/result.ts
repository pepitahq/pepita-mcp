import { PepitaHttpError } from '../../platform';

/** Every handler's return shape. EXPORTED so a test can assert on the string
 *  that actually leaves a tool — the wording of a refusal is model-facing product
 *  copy, and the helper that composes it is not the surface it is read on.
 *
 *  `structuredContent` and `_meta` are optional and used by one tool so far
 *  (`create_upload_link`): an MCP Apps host reads `_meta.ui.resourceUri` to show
 *  an embedded UI, and hands it `structuredContent`. A host without MCP Apps
 *  ignores both and shows the text, which is why the text is always complete. */
export type ToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
};
export const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
export const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

/**
 * ⛔ A ROLE REFUSAL IS AN ERROR THAT SAYS WHAT THE ROLE DOESN'T ALLOW.
 *
 * The app answers an action a person's role doesn't allow with a 403 carrying
 * `code: 'permission_denied'`. Every tool routes its failures through here first,
 * so the model reads one plain sentence it can repeat to the person, instead of a
 * status line or, worse, something that reads as a success. Branch on the CODE,
 * never on the message (see `PepitaHttpError.code`). No vendor, plan or price
 * belongs in this text.
 */
export const PERMISSION_DENIED = 'permission_denied';

/** What each tool does, as the end of "Your role … doesn't allow ___". A tool
 *  missing here still gets a refusal, with the generic wording. */
const ACTIONS: Record<string, string> = {
  list_sites: 'seeing its websites',
  create_site: 'creating websites',
  get_site_status: 'seeing its status',
  list_site_files: 'seeing its files',
  read_site_file: 'reading its files',
  write_site_file: 'changing this file',
  edit_site_file: 'changing this file',
  read_served_page: 'reading its pages',
  delete_site_file: 'deleting files',
  publish_site: 'publishing it',
  create_preview: 'making preview links',
  list_previews: 'seeing its preview links',
  update_preview: 'updating preview links',
  delete_preview: 'deleting preview links',
  list_videos: 'seeing its videos',
  get_video_original_url: 'downloading original videos',
  rename_video: 'renaming videos',
  delete_video: 'deleting videos',
  list_storage_files: 'seeing its Storage files',
  create_upload_link: 'uploading files',
  delete_storage_file: 'deleting Storage files',
  list_email_templates: 'seeing its confirmation emails',
  read_email_template: 'reading confirmation emails',
  write_email_template: 'changing confirmation emails',
  save_email_template: 'saving confirmation emails',
  delete_email_template: 'deleting confirmation emails',
  list_email_template_images: 'seeing confirmation email images',
  delete_email_template_image: 'deleting confirmation email images',
  list_content_templates: 'seeing its collections',
  read_content_template: 'reading collection templates',
  write_content_template: 'changing collection templates',
  read_content_file: 'reading collection files',
  write_content_file: 'changing collection files',
  save_content_template: 'saving collection templates',
  delete_content_template: 'deleting collection templates',
  add_content_image: 'adding images to collection items',
  get_content_image_upload_url: 'adding images to collection items',
  list_content_records: 'seeing collection items',
  add_content_records: 'adding collection items',
  update_content_record: 'changing collection items',
  publish_content_record: 'publishing collection items',
  unpublish_content_record: 'unpublishing collection items',
  delete_content_record: 'deleting collection items',
  get_form_records_count: 'seeing form entries',
  list_form_records: 'seeing form entries',
  get_form_export_url: 'exporting form entries',
  create_form: 'creating forms',
  create_collection: 'creating collections',
  set_name: 'renaming things',
  list_undo_history: 'seeing its undo history',
  undo_step: 'undoing changes',
  redo_step: 'redoing changes',
  claim_site: 'adding websites'
};

/** Tools whose refusal is about the workspace, not one website. */
const WORKSPACE_TOOLS = new Set(['list_sites', 'create_site', 'claim_site']);

/** The sentence a refused tool answers with. Exported for the tests. */
export function refusalText(tool: string, action?: string): string {
  const where = WORKSPACE_TOOLS.has(tool) ? 'in this workspace' : 'on this website';
  return (
    `Your role ${where} doesn't allow ${action ?? ACTIONS[tool] ?? 'this'}. ` +
    'The agency or a workspace Admin can do it.'
  );
}

/** Whether a thrown error, or an answer body, is the app's role refusal. */
export function isPermissionDenied(e: unknown): boolean {
  if (e instanceof PepitaHttpError) return e.code === PERMISSION_DENIED;
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === PERMISSION_DENIED;
}

/** The refusal for `tool` when `e` is a role refusal, else null. */
export function refused(tool: string, e: unknown, action?: string): ToolResult | null {
  return isPermissionDenied(e) ? fail(refusalText(tool, action)) : null;
}

/** Every tool's catch: a role refusal first, then the generic "failed" text. */
export function failed(tool: string, e: unknown): ToolResult {
  return refused(tool, e) ?? fail(`${tool} failed: ${(e as Error).message}`);
}
