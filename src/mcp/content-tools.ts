/**
 * Dynamic content — the handlers behind the nine content tools.
 *
 * Structured exactly like template-tools.ts: no MCP wiring here, each function
 * takes `client` first and returns a plain STRING (or throws an Error whose
 * message is an instruction a model can act on). tools.ts owns the try/catch.
 *
 * A collection is addressed by NAME throughout — an asset id never surfaces,
 * because the name is what a `<pepita-content name="…">` tag spells and so it is
 * the only address a model can also write into a page.
 *
 * THE AUTHORING RULES ARE NOT RETURNED HERE. Appended to every read, they would
 * ride in the model's context with every template it opens. They live in
 * get_building_guide's `dynamic-content` topic instead — the same split
 * runReadEmailTemplate makes for email HTML.
 */
import { readContentSaveResult, type PepitaApi } from '../platform';
import { nameAndTag } from './tools/naming.js';

async function findByName(client: PepitaApi, slug: string, name: string) {
  const all = await client.listContentTemplates(slug);
  return { all, hit: all.find((t) => t.name === name) ?? null };
}

const namesHint = (all: Array<{ name: string }>): string =>
  all.length
    ? `Existing collection names: ${all.map((t) => t.name).join(', ')}.`
    : 'This site has no content templates yet.';

const noCollection = (name: string, all: Array<{ name: string }>): Error =>
  new Error(`No content template for "${name}". ${namesHint(all)}`);

/**
 * LAYOUTS — a collection's second, third, … shape for the same items.
 *
 * The word is the one the owner sees in their editor. The CODE and the WIRE say
 * `variant` (the `<pepita-content variant="…">` attribute, the stored column, the
 * API path), and that split is deliberate: `shape` reads as geometry and `variant`
 * means nothing to a non-technical owner, while the tag has to keep spelling what
 * the deployed API already spells.
 *
 * ⛔ THE DEFAULT LAYOUT IS THE TEMPLATE ITSELF, and it has no name. Every tool
 * here addresses it by OMITTING `layout`, which is exactly what a page does by
 * omitting the attribute. It is a PEER of the named ones rather than their
 * parent — the editor lists it beside them — which is why one set of tools
 * serves both instead of a second family.
 *
 * ⛔ TOLERATES AN ABSENT REGISTRY, and that is not defensiveness for its own sake.
 * This connector runs against whatever `pepita-app` is deployed, and an older
 * server sends no `variants` — so a connector newer than the server it is
 * talking to reads `undefined` here. `Object.keys(undefined)` throws, which would
 * take out `list_content_templates` entirely rather than merely omitting a line.
 */
const layoutNames = (t: { variants?: Record<string, unknown> }): string[] =>
  Object.keys(t.variants ?? {}).sort();

const hasLayout = (t: { variants?: Record<string, unknown> }, layout: string): boolean =>
  // ⛔ `hasOwn`, NEVER `in`. The registry is a JSON.parse'd plain object, so `in`
  // also sees Object.prototype: a layout called `constructor` or `toString` would
  // read as EXISTING — skipping the create branch, writing a working copy for a
  // layout no registry names, and answering a read or a delete with success.
  Object.hasOwn(t.variants ?? {}, layout);

const noLayout = (name: string, layout: string, t: { variants?: Record<string, unknown> }): Error => {
  const have = layoutNames(t);
  return new Error(
    `"${name}" has no layout called "${layout}". ` +
      (have.length
        ? `It has: ${have.join(', ')}. Omit layout for the default one.`
        : 'It has no extra layouts — omit layout for the default one, or write_content_template with a layout to create this one.')
  );
};

export async function runListContentTemplates(client: PepitaApi, slug: string): Promise<string> {
  const all = await client.listContentTemplates(slug);
  if (all.length === 0) {
    return 'No content collections yet. create_collection starts one and returns its tag, the name a page asks for; write_content_template with that tag gives it its template.';
  }
  return all
    .map((t) => {
      const layouts = layoutNames(t);
      // The default is listed among them, unnamed, because that is what it is: a
      // page that names no layout gets it. Saying "1 layout" for a template with
      // none would leave a model with no word for the thing it can already write.
      const shapes = `layouts: default${layouts.length ? `, ${layouts.join(', ')}` : ''}`;
      /**
       * ⛔ READ THE LIVE COLUMNS, NEVER ONLY `cssKey`. That one is the older name
       * of a stylesheet SCRAPED out of the document, and nothing writes it any
       * more — so a collection whose owner just uploaded a stylesheet would be
       * reported as having none, to the very model whose job is writing them.
       * The legacy column still SERVES (a compat shim), so it counts as "has a
       * stylesheet" too, but it can never be the only thing asked.
       */
      const files = [
        t.styleSha || t.cssKey ? 'style.css' : null,
        t.scriptSha ? 'script.js' : null
      ].filter(Boolean);
      const has = files.length ? `, files: ${files.join(' + ')}` : ', no style.css or script.js';
      return `${nameAndTag(t.name, t.displayName)} — ${t.sizeBytes} bytes, sha: ${t.sha}${has}, ${shapes}`;
    })
    .join('\n');
}

/**
 * The template's SOURCE document — head, style and all.
 *
 * `readContentTemplateSource` goes through the `open` endpoint, and the
 * alternatives are not interchangeable: the by-name endpoint answers the RENDER
 * body, already stripped of `<head>` and `<style>`, so reading that and writing it
 * back would delete the owner's styling without a word.
 */
export async function runReadContentTemplate(
  client: PepitaApi,
  slug: string,
  name: string,
  layout?: string | null
): Promise<string> {
  const { all, hit } = await findByName(client, slug, name);
  if (!hit) throw noCollection(name, all);
  if (layout && !hasLayout(hit, layout)) throw noLayout(name, layout, hit);
  const html = await client.readContentTemplateSource(slug, hit.id, layout);
  return [
    `collection: ${hit.name}`,
    `layout: ${layout ?? 'default'}`,
    'This is the COMPLETE template document — keep its <head> and its <style>, since only the',
    "head's first <style> survives into the page. For the full authoring rules call",
    'get_building_guide with topic "dynamic-content".',
    '--- template ---',
    html
  ].join('\n');
}

/**
 * Create or replace a collection's template.
 *
 * The two branches write different copies, and a model needs to know which: a
 * CREATE goes through the source, so it is saved as it is created, while an
 * UPDATE writes the working copy and waits for save_content_template.
 */
export async function runWriteContentTemplate(
  client: PepitaApi,
  a: { slug: string; name: string; html: string; layout?: string | null }
): Promise<string> {
  const { hit } = await findByName(client, a.slug, a.name);

  if (a.layout) {
    /**
     * A layout hangs off a template, so there is nothing to create it on until the
     * collection exists. Refused rather than silently creating the collection too:
     * a model that mistyped the collection name would otherwise get a second,
     * empty collection and a layout on it, and nothing would look wrong.
     */
    if (!hit) {
      throw new Error(
        `No content template for "${a.name}" — create the collection first by calling this without a layout, then add "${a.layout}" to it.`
      );
    }
    // CREATE writes the saved copy directly (a layout that does not exist has no
    // working copy to write into); UPDATE writes the working copy and waits for a
    // save. The same split the collection itself has one level up.
    if (!hasLayout(hit, a.layout)) {
      await client.createContentLayout(a.slug, hit.id, a.layout, a.html);
      return [
        `Created and saved the "${a.layout}" layout of "${a.name}".`,
        'A page asks for it by name:',
        `<pepita-content mode="list" name="${a.name}" variant="${a.layout}"></pepita-content>`,
        'Pages that name no layout keep rendering the default one.'
      ].join('\n');
    }
    await client.writeContentTemplate(a.slug, hit.id, a.html, a.layout);
    return (
      `Updated the "${a.layout}" layout of "${a.name}" — its working copy. Pages using this layout ` +
      'still render the previous version; call save_content_template with the same layout to change that.'
    );
  }

  if (!hit) {
    // Two ways here, told apart by nothing in this response: the tag came from
    // create_collection (the intended flow), or it is a name never seen before,
    // which still creates, as clients written before create_collection expect.
    // So the result says only what holds for both.
    const res = await client.createContentTemplate(a.slug, a.name, a.html);
    // Deliberately silent about saving: telling a model to save what is already
    // saved is worse than saying nothing, and it would spend a tool call.
    return [
      `Created and saved the "${a.name}" collection (sha ${res.sha}).`,
      `Its tag "${a.name}" never changes; to rename the collection, use set_name.`,
      'Now place it in a page — no tool does that, so write the tag with write_site_file:',
      `<pepita-content mode="list" name="${a.name}"></pepita-content>`,
      'Then add items with add_content_records.'
    ].join('\n');
  }
  await client.writeContentTemplate(a.slug, hit.id, a.html);
  return (
    `Updated the "${a.name}" template's working copy. The site still renders the previous ` +
    'version — call save_content_template to change that.'
  );
}

export async function runSaveContentTemplate(
  client: PepitaApi,
  slug: string,
  name: string,
  layout?: string | null
): Promise<string> {
  const { all, hit } = await findByName(client, slug, name);
  if (!hit) throw noCollection(name, all);
  if (layout && !hasLayout(hit, layout)) throw noLayout(name, layout, hit);
  const { changed, failed } = readContentSaveResult(
    await client.saveContentTemplate(slug, hit.id, layout)
  );
  const what = layout ? `"${layout}" layout of "${name}"` : `whole "${name}" collection`;
  /**
   * ⛔ A PARTIAL SAVE IS REPORTED, and reading the answer as a plain boolean is
   * what would hide it: a collection save answers with two LISTS, and an empty
   * `saved` array is TRUTHY — so "nothing to save" would come back as a
   * successful save while `failed` went unread.
   */
  if (failed.length > 0) {
    throw new Error(
      `Some of the ${what} could not be saved: ${failed.map((f) => f.reason).join('; ')}. ` +
        'Read the collection back before writing again — this is not all-or-nothing.'
    );
  }
  return changed
    ? `Saved the ${what} — the site's pages render it now.`
    : `The ${what} has no unsaved edits — the pages already render the current version.`;
}

export async function runDeleteContentTemplate(
  client: PepitaApi,
  slug: string,
  name: string,
  layout?: string | null
): Promise<string> {
  const { all, hit } = await findByName(client, slug, name);
  if (!hit) throw noCollection(name, all);
  if (layout && !hasLayout(hit, layout)) throw noLayout(name, layout, hit);
  await client.deleteContentTemplate(slug, hit.id, layout);
  if (layout) {
    return (
      `Deleted the "${layout}" layout of "${name}". The collection, its items and its other ` +
      `layouts are untouched — but every <pepita-content name="${name}" variant="${layout}"> on ` +
      'the site falls back to whatever static markup sits inside the tag until a layout with that ' +
      'name exists again.'
    );
  }
  const had = layoutNames(hit);
  return (
    `Deleted the "${name}" template` +
    (had.length ? ` and all ${had.length} of its extra layouts (${had.join(', ')})` : '') +
    `. Its items are KEPT — writing a template with the same name again brings them back — but ` +
    `every <pepita-content name="${name}"> on the site falls back to whatever static markup sits ` +
    'inside the tag.'
  );
}

export async function runListContentRecords(
  client: PepitaApi,
  a: { slug: string; name: string; oldest?: boolean }
): Promise<string> {
  // No `limit` is forwarded, and none is accepted: the route's own default is a
  // sane page (100), while a content record caps at 64 kB — so a caller-chosen
  // limit is a context hazard with no upside. `total` below is how a model learns
  // there is more.
  const opts = a.oldest ? { oldest: true } : {};
  const { records, total, oldestFirst } = await client.getContentRecords(a.slug, a.name, opts);
  if (records.length === 0) {
    return `"${a.name}" has no items yet. Add some with add_content_records.`;
  }
  const head =
    `${a.name} — ${records.length} of ${total} item${total === 1 ? '' : 's'}, ` +
    `${oldestFirst ? 'oldest' : 'newest'} first.` +
    (total > records.length && !oldestFirst
      ? ' Pass oldest true to reach the other end — a newest-first page cannot.'
      : '');
  const lines = records.map((r) => {
    const fields = Object.entries(r.data)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
      .join(' · ');
    // The state leads the line: the question this listing exists to answer
    // is most often "what have I not published yet".
    return `- ${r.live ? 'LIVE ' : 'DRAFT'} · id ${r.id} · address ${r.slug ?? '(none)'} · ${fields}`;
  });
  return [head, '', ...lines].join('\n');
}

export async function runAddContentRecords(
  client: PepitaApi,
  a: { slug: string; name: string; records: unknown[] }
): Promise<string> {
  if (!Array.isArray(a.records)) {
    throw new Error('records must be an ARRAY of items, even for a single one: [{ "title": "…" }].');
  }
  if (a.records.length === 0) throw new Error('records is empty — nothing to add.');
  const res = await client.addContentRecords(a.slug, a.name, a.records);
  const created = res.records;
  const lines = created.map((r) => `- id ${r.id} · address ${r.slug}`);
  // ⛔ `=== false`, never `!res.hasTemplate`: an older pepita-app omits the field,
  // and falsiness would tell every model on every add that the layout is missing.
  const layoutNote =
    res.hasTemplate === false
      ? '\n\nThis collection has no layout yet, so these items appear on no page. ' +
        'Write one with write_content_template, or check the collection name is the one you meant — ' +
        'a name nothing renders makes a second, empty collection rather than an error.'
      : '';
  return [
    `Added ${created.length} item${created.length === 1 ? '' : 's'} to "${a.name}". They are ` +
      'added as DRAFTS — visible in the editor and on preview links, and not on the live site until published.' +
      layoutNote,
    '',
    ...lines
  ].join('\n');
}

export async function runUpdateContentRecord(
  client: PepitaApi,
  a: { slug: string; name: string; id: string; data: unknown }
): Promise<string> {
  await client.putContentRecord(a.slug, a.name, a.id, a.data);
  return `Replaced item ${a.id} in "${a.name}". Its published state is unchanged — editing never publishes or unpublishes an item.`;
}

export async function runDeleteContentRecord(
  client: PepitaApi,
  a: { slug: string; name: string; id: string }
): Promise<string> {
  await client.deleteContentRecord(a.slug, a.name, a.id);
  return `Deleted item ${a.id} from "${a.name}". It is gone from the site and cannot be recovered.`;
}

/**
 * Publish or unpublish one record. One helper for both verbs — they differ by a
 * boolean and nothing else, and two copies would be two places for the wording
 * about what does NOT happen (nothing is deleted) to drift.
 */
export async function runSetContentRecordLive(
  client: PepitaApi,
  a: { slug: string; name: string; id: string },
  live: boolean
): Promise<string> {
  await client.setContentRecordLive(a.slug, a.name, a.id, live);
  return live
    ? `Published item ${a.id} in "${a.name}". It is on the live site now, wherever the collection is placed.`
    : `Unpublished item ${a.id} in "${a.name}". It is off the live site and still in the editor as a draft — nothing was deleted.`;
}

/**
 * ── A RECORD'S PICTURES ───────────────────────────────────────────────────────
 *
 * An `{{image:}}` field accepts ONLY an address pepita minted, so filling one means
 * getting bytes into pepita first. A model cannot do that directly: it SEES an
 * image in its context, it never holds one as text, and MCP carries no channel from
 * a client's attachment to a server. So there are exactly two ways in, and which
 * one applies is decided by what the caller has:
 *
 *   an ADDRESS  → `runAddContentImage`, and the APP fetches it
 *   a FILE      → `runContentImageUploadUrl`, and the caller's own shell POSTs it
 *
 * Neither is a fallback for the other. A model reading claude.ai has no shell and a
 * model with a shell has no public URL for a local file.
 */
export async function runAddContentImage(
  client: PepitaApi,
  a: { slug: string; name: string; url: string }
): Promise<string> {
  const url = await client.addContentImageFromUrl(a.slug, a.name, a.url);
  return [
    `Added the picture to "${a.name}".`,
    `Its address is: ${url}`,
    'Put that value in the record\'s image field — write it verbatim, it is the only form an',
    'image field accepts. The picture is stored now; the RECORD is what still has to be written.'
  ].join('\n');
}

export async function runContentImageUploadUrl(
  client: PepitaApi,
  a: { slug: string; name: string }
): Promise<string> {
  const t = await client.contentImageUploadTicket(a.slug, a.name);
  const mins = Math.max(1, Math.round((t.expiresAt - Date.now()) / 60_000));
  const mb = Math.round(t.maxBytes / (1024 * 1024));
  return [
    `POST the file's raw bytes to this address — it needs no other credential, it expires in about ${mins} minutes, and it takes ONE file up to ${mb} MB:`,
    '',
    t.example,
    '',
    // ⛔ SAID IN WORDS, not only shown in the command. A model that writes its own
    // invocation will reach for `curl --data-binary`, which sends a FORM
    // content-type and no Origin — and the app's cross-site-form guard then
    // answers 403 before the ticket is looked at, naming a form submission nobody
    // sent. The example carries the header; this sentence is what survives being
    // paraphrased.
    `Send it as \`Content-Type: ${t.contentType}\` — a form content-type is refused before the`,
    'upload is read, so keep that header whatever command you use.',
    'The reply is {"url": "…"} — that url is what goes in the record\'s image field.',
    'If you cannot run commands, give the line above to the person you are working with.'
  ].join('\n');
}

/**
 * A COLLECTION'S OWN STYLESHEET AND SCRIPT — one of each, applying to every
 * layout it has.
 *
 * ⛔ ADDRESSED BY FILE NAME (`style.css` / `script.js`) rather than by a `kind`
 * word, because those are the names the owner sees in their editor and the names
 * this file actually has in storage. A model that has read the guide and an
 * owner looking at the panel are then talking about the same thing.
 *
 * Two tools rather than four (`read_`/`write_` × two files): the file is a VALUE
 * out of a fixed set, not a switch, so there is no flag to get backwards — which
 * is the reasoning that DID force publish/unpublish into two verbs.
 */
const CONTENT_FILES = { 'style.css': 'style', 'script.js': 'script' } as const;
export type ContentFileName = keyof typeof CONTENT_FILES;

export async function runReadContentFile(
  client: PepitaApi,
  slug: string,
  name: string,
  file: ContentFileName
): Promise<string> {
  const { all, hit } = await findByName(client, slug, name);
  if (!hit) throw noCollection(name, all);
  const text = await client.readContentAsset(slug, hit.id, CONTENT_FILES[file]);
  /**
   * ⛔ EMPTY, NOT NULL. The read goes through the live editing document, which
   * seeds an absent file as an EMPTY one — because the way to give a collection
   * its first script is to type into one. So `null` is not what an absent file
   * looks like; saying "has no script.js" is still the right answer, and
   * emptiness is what means it.
   *
   * An ordinary state, not a failure — which is what stops a model reporting a
   * missing file as a broken site.
   */
  if (!text || !text.trim()) return `"${name}" has no ${file}.`;
  return text;
}

export async function runWriteContentFile(
  client: PepitaApi,
  slug: string,
  name: string,
  file: ContentFileName,
  text: string
): Promise<string> {
  const { all, hit } = await findByName(client, slug, name);
  if (!hit) throw noCollection(name, all);
  await client.writeContentAsset(slug, hit.id, CONTENT_FILES[file], text);
  /**
   * ⛔ THE WORKING COPY, AND THE RESULT MUST SAY SO. A collection's files have a
   * working copy like its layouts. A model told the change was live would report
   * it as done, and the owner would find their site unchanged.
   */
  if (!text.trim()) {
    return `Emptied ${file} for "${name}". Call save_content_template with no layout to make that the version pages use.`;
  }
  return `Wrote ${file} for "${name}" (${text.length} chars). It is the WORKING copy — call save_content_template with no layout to promote the whole collection, or tell the owner to press Save on it in Content.`;
}

