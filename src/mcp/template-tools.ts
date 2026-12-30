/**
 * Confirmation-email template tool HANDLERS — pure functions over PepitaApi,
 * exported so tests can drive them without an McpServer. tools.ts wires them.
 *
 * The model addresses templates BY FORM NAME (the product's own key: a
 * template fires for the form whose `_form` value matches its name). Asset
 * ids never surface — they are resolved inside, per call.
 *
 * Images are read-only + delete here, DELIBERATELY with no upload tool: a
 * model cannot practically hand over image bytes, and a "fetch this URL for
 * me" variant would be an SSRF surface for nothing. Uploading is the EDITOR's
 * job — it has the owner and their file picker.
 */
import { PepitaHttpError, templateImageUrl, siteLiveHost, type PepitaApi } from '../platform';

export interface WriteEmailTemplateArgs {
  slug: string;
  form_name: string;
  html?: string;
  subject?: string;
  from?: string;
  from_name?: string;
  /** Where a reply goes — ONE full address, on any domain, needing no DNS.
   *  ABSENT leaves the stored value alone; '' clears it (a reply then goes to
   *  the sender address). Never invented by a model: only the owner knows which
   *  of their mailboxes receives mail. */
  reply_to?: string;
  /** Required when the template already exists (CAS). Omit to create. */
  expected_sha?: string;
}

async function findByName(client: PepitaApi, slug: string, formName: string) {
  const all = await client.listTemplates(slug);
  return { all, hit: all.find((t) => t.name === formName) ?? null };
}

const namesHint = (all: Array<{ name: string }>): string =>
  all.length ? `Existing template form names: ${all.map((t) => t.name).join(', ')}.` : 'This site has no templates yet.';

export async function runListEmailTemplates(client: PepitaApi, slug: string): Promise<string> {
  const all = await client.listTemplates(slug);
  if (all.length === 0) return 'No confirmation-email templates yet. write_email_template creates one for a form.';
  return all
    .map((t) => `${t.name} — subject: "${t.subject}", from: "${t.fromName}" <${t.from}@…>, sha: ${t.sha}`)
    .join('\n');
}

export async function runReadEmailTemplate(client: PepitaApi, slug: string, formName: string): Promise<string> {
  const { all, hit } = await findByName(client, slug, formName);
  if (!hit) throw new Error(`No template for form "${formName}". ${namesHint(all)}`);
  const t = await client.readTemplate(slug, hit.id);
  return [
    `form: ${t.name}`, `sha: ${t.sha} (pass as expected_sha when updating)`,
    `subject: ${t.subject}`, `from: "${t.fromName}" <${t.from}@…>`,
    // Printed even when empty, with the value stating what empty MEANS: a model
    // that sees no line cannot tell "no reply address" from "this surface does
    // not report one", and would offer to set one that is already set.
    `reply_to: ${t.replyTo || '(none — replies to this email are lost)'}`,
    `recipient: the form's "email" field (fixed — the form must contain an input named email)`,
    '--- body (HTML; {{field}} placeholders fill from the submission in BOTH the subject and the body) ---', t.html
  ].join('\n');
}

/**
 * Create, translating the two HTTP failures a model can actually act on into
 * instructions. The raw status stays in the message (it is real information),
 * but a bare `POST /api/v1/sites/… → 400 {"message":…}` tells the model nothing
 * about what to do next — the same reason the needs-sha and CAS-conflict paths
 * below are hand-written rather than passed through.
 */
async function createOrExplain(client: PepitaApi, a: WriteEmailTemplateArgs) {
  try {
    return await client.createTemplate(a.slug, a.form_name, a.html);
  } catch (e) {
    if (e instanceof PepitaHttpError && e.status === 400) {
      throw new Error(
        `pepita refused the template name "${a.form_name}". A template is matched to a form BY NAME, so the name must be a valid form name: letters, digits, - and _, 1–64 characters (no spaces). Pass the form's _form value verbatim. Server said: ${e.message}`
      );
    }
    if (e instanceof PepitaHttpError && e.status === 409) {
      throw new Error(
        `A template for form "${a.form_name}" already exists — it appeared between this call's lookup and its write. Call read_email_template for "${a.form_name}" and retry with the sha it returns as expected_sha, which updates the existing template instead of creating a second one. Server said: ${e.message}`
      );
    }
    throw e;
  }
}

/** The trailing facts a model needs after a create: the sha it would otherwise
 *  have to round-trip for, and the display name that was ACTUALLY stored — with
 *  no `from_name` pepita defaults it to the site's own name, which is exactly
 *  what an inbox should not show, so say so rather than leaving it silent. */
const createdTail = (sha: string, fromName: string, defaulted: boolean): string =>
  [
    defaulted
      ? `Sender display name defaulted to "${fromName}" (pepita used the site's own name) — set from_name to the business's real name if that is not what you want an inbox to show.`
      : `Sender display name: "${fromName}".`,
    `sha: ${sha} (pass as expected_sha to update it).`
  ].join(' ');

export async function runWriteEmailTemplate(client: PepitaApi, a: WriteEmailTemplateArgs): Promise<string> {
  const { hit } = await findByName(client, a.slug, a.form_name);
  const envelope = {
    ...(a.subject !== undefined && { subject: a.subject }),
    ...(a.from !== undefined && { from: a.from }),
    ...(a.from_name !== undefined && { fromName: a.from_name }),
    ...(a.reply_to !== undefined && { replyTo: a.reply_to })
  };

  if (!hit) {
    // CREATE. The server seeds a full starter body when html is absent.
    const created = await createOrExplain(client, a);
    const wantsEnvelope = Object.keys(envelope).length > 0;
    const seeded = a.html === undefined;
    if (!wantsEnvelope) {
      return [
        seeded
          ? `Created template for form "${a.form_name}" with pepita's starter body.`
          : `Created template for form "${a.form_name}".`,
        createdTail(created.sha, created.fromName, a.from_name === undefined)
      ].join(' ');
    }
    // The PUT is a FULL OVERWRITE, so it has to restate the body. When the
    // caller supplied none, the body that exists is the one the server just
    // seeded — read it back rather than writing '' over it (which would blank a
    // brand-new template while reporting success).
    const html = a.html !== undefined ? a.html : (await client.readTemplate(a.slug, created.id)).html;
    const r = await client.updateTemplate(a.slug, created.id, {
      content: html,
      expectedSha: created.sha,
      ...envelope
    });
    if (!r.ok) throw new Error(`Template created but the envelope write raced another writer (current sha ${r.conflict.currentSha}). Read it and retry the envelope.`);
    return [
      seeded
        ? `Created template for form "${a.form_name}" with pepita's starter body and set its envelope.`
        : `Created template for form "${a.form_name}" and set its envelope.`,
      createdTail(r.sha, a.from_name ?? created.fromName, a.from_name === undefined)
    ].join(' ');
  }

  // UPDATE — the WORKING COPY. No sha is required any more, and requiring one
  // would be a promise kept here and ignored on the server: an update writes the
  // working copy, which is CRDT-merged (concurrent writes merge, so there is no
  // "which version am I overwriting" to assert), and the sha a caller reads
  // describes the SAVED copy — the one an update does not touch. CAS lives where
  // it still means something: on Save.
  //
  // A sha is still ACCEPTED and passed through: a model may send one, and the
  // server needs it for the compat path (a template with no working copy, where
  // the write does land on the saved copy). Absent, the current sha stands in.
  const expectedSha = a.expected_sha ?? hit.sha;
  // Envelope-only update still needs the current body (the PUT is full-overwrite) —
  // dropping this read would blank the template body.
  const html = a.html !== undefined ? a.html : (await client.readTemplate(a.slug, hit.id)).html;
  const r = await client.updateTemplate(a.slug, hit.id, {
    content: html,
    expectedSha,
    ...envelope
  });
  if (!r.ok) {
    throw new Error(
      `Conflict: the template changed since your read (current sha ${r.conflict.currentSha}). Current subject: "${r.conflict.currentSubject}". Re-read with read_email_template, merge, and retry.`
    );
  }
  return [
    `Updated the "${a.form_name}" template's working copy.`,
    'It does not change the emails people receive until the site owner saves it',
    "in the editor: FORMS, the Save button on that form's block."
  ].join(' ');
}

/** Promote one template's working copy — the connector's twin of the editor's Save
 *  button. Named after what it does to the object, not to a site: a template is
 *  the one thing in pepita that HAS a Save. */
export async function runSaveEmailTemplate(
  client: PepitaApi,
  slug: string,
  formName: string
): Promise<string> {
  const { all, hit } = await findByName(client, slug, formName);
  if (!hit) throw new Error(`No template for form "${formName}". ${namesHint(all)}`);
  const r = await client.saveTemplate(slug, hit.id);
  if (r.ok) {
    return `Saved the "${formName}" template — it is now the version people receive.`;
  }
  if (r.reason === 'nothing-to-save') {
    return `The "${formName}" template has no unsaved edits — the version people receive is already current.`;
  }
  throw new Error(`Could not save the "${formName}" template: ${r.reason}`);
}

export async function runDeleteEmailTemplate(client: PepitaApi, slug: string, formName: string): Promise<string> {
  const { all, hit } = await findByName(client, slug, formName);
  if (!hit) throw new Error(`No template for form "${formName}". ${namesHint(all)}`);
  await client.deleteTemplate(slug, hit.id);
  return `Deleted the "${formName}" template — confirmation emails for that form stop going out.`;
}

/** The images beside a template's saved body. No upload tool exists (see the
 *  file header) — this lists what's there and gives each one's URL on the
 *  site's OWN host (`{slug}.pepita.page`, which always serves — every site
 *  host answers the route), for confirming the image exists or handing it to
 *  the site owner. It is NOT the address to write into the body: the model
 *  must reference the BARE FILENAME instead, since pepita rewrites that to an
 *  absolute URL at send time against whichever host the confirmation email
 *  actually sends from — a value that already carries a host would be left
 *  untouched forever, pinned to this one even if the sending domain differs. */
export async function runListEmailTemplateImages(
  client: PepitaApi,
  slug: string,
  formName: string
): Promise<string> {
  const { all, hit } = await findByName(client, slug, formName);
  if (!hit) throw new Error(`No template for form "${formName}". ${namesHint(all)}`);
  const images = await client.templateImages(slug, hit.id);
  if (images.length === 0) {
    return `The "${formName}" template has no images yet. There is no upload tool here — the site owner ` +
      'adds images in the editor, under Forms.';
  }
  const host = siteLiveHost(slug);
  return (
    'Reference these by BARE FILENAME in <img src> (e.g. `<img src="' + images[0].name + '">`) — pepita ' +
    "makes it absolute at send time. The URL below is only to confirm the image exists or to hand to " +
    "the site owner; it is not necessarily the host the email sends from.\n" +
    images.map((i) => `${i.name} (${i.size} bytes): ${templateImageUrl(host, hit.id, i.name)}`).join('\n')
  );
}

export async function runDeleteEmailTemplateImage(
  client: PepitaApi,
  slug: string,
  formName: string,
  name: string
): Promise<string> {
  const { all, hit } = await findByName(client, slug, formName);
  if (!hit) throw new Error(`No template for form "${formName}". ${namesHint(all)}`);
  await client.removeTemplateImage(slug, hit.id, name);
  return `Deleted ${name} from the "${formName}" template. If the body still references it, that <img> will break.`;
}
