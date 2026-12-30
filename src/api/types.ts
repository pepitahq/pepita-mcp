import type { TemplateImageMeta, TemplateMeta } from '../platform/wire';
import type { ContentTemplateMeta } from '../platform/wire';
import type { CollectionKind } from '../platform/wire';
import type { FormRecordWire } from '../platform/forms';
import type { StorageListing, UploadRequestBody, UploadRequestTicket } from './storage';
import type { UndoHistoryApi } from './undo';
import type { OnboardingApi } from './onboarding';
import type { AnonymousApi, AnonymousAuth } from './anonymous';
export { undoHistoryApi } from './undo';

/** The pepita API client: shapes it sends and receives. */

export type Encoding = 'utf-8' | 'base64';

export interface TreeFile {
  path: string;
  content: string;
  encoding: Encoding;
  /** The file's real byte length, from the row. Required since binaries stopped
   *  carrying content — a reader measuring `content` gets 0 for every image. */
  size?: number;
  sha: string;
  dirty: boolean;
  /** True iff the path was ever committed to any ref. Older servers omit it —
   *  readers must treat absence as false. */
  committed?: boolean;
}

export interface TreeResponse {
  headSha: string;
  /** The tree's source: the working copy, `main` (live), or a preview name. */
  branch: string;
  files: TreeFile[];
  deletions: string[];
}

export interface SiteRef {
  /** The site's TAG — its address, never changes. */
  slug: string;
  /** The site's NAME. Optional: an older server sends none. */
  name?: string;
  createdAt: number;
  /** The workspace the site belongs to. Absent from an older server; null for a
   *  site not yet in one. */
  workspace?: { id: string; name: string } | null;
}

/** One workspace the account belongs to, as `GET /api/v1/workspaces` lists it. */
export interface WorkspaceRef {
  id: string;
  name: string;
  /** Shown as Owner, Admin (`co_owner`), Team member (`admin`), Editor. */
  role: 'owner' | 'co_owner' | 'admin' | 'editor';
  can: { createSite: boolean };
}

/** The wire shape of one asset row as `GET/POST /api/v1/sites/[slug]/assets`
 *  returns it (the route's `publicAssetColumns`). `originalKey` is deliberately
 *  absent — it points into the private bucket and is never handed to a client. */
export interface VideoAsset {
  id: string;
  kind: 'image' | 'video';
  status: 'uploading' | 'processing' | 'ready' | 'failed';
  originalFilename: string | null;
  sourceSha: string | null;
  sizeBytes: number | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  masterUrl: string | null;
  posterUrl: string | null;
  errorMessage: string | null;
  createdAt: number;
  readyAt: number | null;
}

export interface ServedPageWire {
  status: number;
  contentType: string | null;
  /** null unless `reason` is 'ok'. A truncated document reads as a broken one, so
   *  the server refuses rather than cutting. */
  html: string | null;
  /** WHY the body is absent, decided by the server. A caller must not re-derive
   *  it from the content-type: two copies of one rule across a package boundary
   *  agree until they do not. Older servers omit
   *  the field — treat an absent one as 'ok' iff `html` is present. */
  reason?: 'ok' | 'too-large' | 'not-text' | 'redirect';
  /** Where a 3xx points, and the only useful part of one. */
  location?: string | null;
  bytes: number;
}

export interface SiteOverviewWire {
  /** The tag and the name; absent from an older server. */
  slug?: string;
  name?: string;
  createdAt: number;
  files: { total: number; changed: number; deleted: number; lastEditedAt: number | null };
  content: Array<{ name: string; items: number; drafts: number }>;
  /** How many EXIST — the lists above are capped, so a caller printing one
   *  without this says a site has 25 of something when it has 200. */
  totals?: {
    content: number;
    contentTemplates: number;
    forms: number;
    emailTemplates: number;
    previews: number;
  };
  contentTemplates: Array<{ name: string; layouts: number }>;
  forms: Array<{ name: string; records: number }>;
  emailTemplates: string[];
  videos: number;
  previews: Array<{ name: string; createdAt: number }>;
}

export interface PepitaApiOptions {
  apiBase: string;
  /** The signed-in caller's token. Ignored when `anonymous` is set. */
  token?: string;
  /** A caller with no account, for a site built before sign-in (api/anonymous.ts). */
  anonymous?: AnonymousAuth;
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export interface PepitaApi extends UndoHistoryApi, OnboardingApi, AnonymousApi {
  /** One topic of the building guide, as plain text. */
  buildingGuide(topic: string): Promise<string>;
  /** Low-level authed fetch (used e.g. for the zip download stream). */
  raw(path: string, init?: RequestInit): Promise<Response>;
  json<T>(path: string, init?: RequestInit): Promise<T>;
  listSites(): Promise<SiteRef[]>;
  listWorkspaces(): Promise<WorkspaceRef[]>;
  createSite(
    name: string,
    opts?: { embeddable?: boolean; aiVisible?: boolean; workspaceId?: string }
  ): Promise<{ slug: string; name?: string; liveUrl: string; draftUrl?: string; workspace?: { id: string; name: string }; billingNote?: string }>;
  /** Change the site's NAME. Its slug, and so its address, stay. Admins only. */
  renameSite(slug: string, name: string): Promise<{ slug: string; name: string }>;
  /** A new form or collection: a tag generated from `name`, stored with it. */
  createCollection(slug: string, kind: CollectionKind, name: string): Promise<{ tag: string; name: string }>;
  /** Change a form's or collection's NAME, found by its tag. The tag stays. */
  renameCollection(slug: string, tag: string, name: string): Promise<{ tag: string; name: string }>;
  /** Read a tree: the working copy (default), `main` (live), or a preview name. */
  /**
   * ⛔ A BINARY FILE'S `content` IS ALWAYS EMPTY HERE. The entry still carries
   * path, sha, size and encoding, but the route does not inline bytes: shipping
   * every image in the site on every call would make a large site unreadable
   * (the worker runs out of resources).
   *
   * Nothing on this surface needs them: `list_site_files` reads paths and
   * `read_site_file` refuses a binary by its encoding without touching content.
   */
  getTree(slug: string, branch?: string): Promise<TreeResponse>;
  /**
   * `expectedSha` OPTIONAL, and its ABSENCE is what every existing caller wants:
   * omitting the field entirely skips the compare-and-set, which is the blind
   * overwrite `write_site_file` has always done. Passing the
   * sha a read just returned turns the write into a CAS — the route answers
   * `409` with `{error:'stale', currentSha, currentContent}` when the file moved
   * underneath — and that is what makes a read-splice-write edit safe to do from
   * outside the worker, where nothing holds a lock across the two calls.
   */
  writeFile(
    slug: string,
    path: string,
    content: string,
    encoding: Encoding,
    expectedSha?: string
  ): Promise<void>;
  deleteFile(slug: string, path: string): Promise<void>;
  publish(slug: string): Promise<{ productionUrl: string }>;
  /** Create a new shareable preview link from the current working copy. */
  createPreview(slug: string): Promise<{ name: string; url: string; sha: string }>;
  listPreviews(slug: string): Promise<Array<{ name: string; url: string; sha: string; createdAt: number }>>;
  /** Push the current working copy onto an existing preview — same link, new content. */
  updatePreview(slug: string, name: string): Promise<{ name: string; url: string; sha: string }>;
  deletePreview(slug: string, name: string): Promise<void>;
  /** What the site IS — counts and names, never contents. ONE cheap database read,
   *  meant to be the first call of a session: a model that has not asked about
   *  content collections treats them as absent, and builds pages that link to
   *  nothing. The file LIST is deliberately not in it (`getTree` has that). */
  siteOverview(slug: string): Promise<SiteOverviewWire>;
  /**
   * What a VISITOR would receive for one address — the response, not the source.
   * `state` defaults to the unpublished working copy, which is the only view
   * nothing outside pepita can reach and the one a caller checking its own work
   * needs.
   */
  servedPage(
    slug: string,
    path: string,
    state?: 'working' | 'live' | `preview:${string}`
  ): Promise<ServedPageWire>;
  listFormCollections(slug: string): Promise<FormCollection[]>;
  /** The WHOLE collection — every source, every record, one response, no page
   *  and no cursor (ingest caps a form at 10 000 records × 1000 chars, so the
   *  worst case is a few tens of MB). `fields` is the complete column set for the
   *  whole collection, not a first-page snapshot. The caller filters by
   *  source client-side (`filterByBranch`) — the server does not accept a
   *  `?branch` parameter on this endpoint. Throws (via `PepitaHttpError` with
   *  `.code === 'form_fields_too_wide'`) if the collection has more than
   *  `FORM_MAX_FIELDS` distinct field names across its records. */
  getFormRecords(
    slug: string,
    name: string
  ): Promise<{ fields: string[]; records: FormRecordWire[] }>;
  /** One form's submissions as a file — the SAME endpoint the editor's download
   *  button and an MCP export URL hit, so the editor and the MCP tools can never
   *  produce different files from the same data. All of this source's rows, no
   *  `FORM_RECORDS_PAGE` cap (half an export is not an export); `truncated` is
   *  true iff one of the server's own caps cut it short — it bounds both total
   *  bytes and total rows, and either can trip. Report it, don't hide it. */
  exportFormRecords(
    slug: string,
    name: string,
    opts: { format: 'xlsx' | 'csv' | 'json'; branch?: string }
  ): Promise<{ bytes: Uint8Array; truncated: boolean }>;
  listTemplates(slug: string): Promise<TemplateMeta[]>;
  readTemplate(slug: string, id: string): Promise<TemplateMeta & { html: string }>;
  createTemplate(
    slug: string,
    name: string,
    html?: string
  ): Promise<{
    id: string;
    name: string;
    sha: string;
    subject: string;
    from: string;
    fromName: string;
    toField: string;
    replyTo: string;
  }>;
  /** Throws PepitaHttpError on non-409 failures; a 409 RESOLVES to the conflict object. */
  updateTemplate(
    slug: string,
    id: string,
    body: {
      content: string;
      expectedSha: string;
      subject?: string;
      from?: string;
      fromName?: string;
      /** Where a reply goes. ABSENT inherits the saved value, so a body-only
       *  write can never clear one. */
      replyTo?: string;
    }
  ): Promise<{ ok: true; sha: string } | { ok: false; conflict: TemplateWriteConflict }>;
  /** Promote a template's working copy to the version people receive. Resolves
   *  to `nothing-to-save` when the working copy already equals the saved copy —
   *  a no-op, not a failure, and the one 409 a caller should not shout about. */
  saveTemplate(
    slug: string,
    id: string
  ): Promise<{ ok: true } | { ok: false; reason: 'nothing-to-save' | string }>;
  deleteTemplate(slug: string, id: string): Promise<void>;
  /** The images stored alongside a template's saved body. The server answers
   *  `{name, size}` only — never a URL — because the URL is host-dependent and
   *  always derivable client-side with `templateImageUrl` (this package). */
  templateImages(slug: string, id: string): Promise<TemplateImageMeta[]>;
  /** Uploads raw image bytes under `name`. Throws PepitaHttpError with the
   *  server's own message on every rejection (bad name, wrong format, over a
   *  cap, duplicate name) — the store's messages are written for a person, so
   *  pass them through rather than rewording. */
  uploadTemplateImage(
    slug: string,
    id: string,
    name: string,
    /**
     * `Uint8Array<ArrayBuffer>`, not a bare `Uint8Array`. Since TS 5.7 the type is
     * generic over its buffer kind, and only a view over a NON-shared ArrayBuffer
     * satisfies `BodyInit` — a `SharedArrayBuffer` view does not. Every real caller
     * already has one (`new Uint8Array(await file.arrayBuffer())`), so saying so
     * here is more honest than casting at the fetch and pretending the type did
     * not change.
     */
    bytes: Uint8Array<ArrayBuffer>
  ): Promise<TemplateImageMeta>;
  removeTemplateImage(slug: string, id: string, name: string): Promise<void>;

  // ── Dynamic content: templates (the SHAPE) ───────────────────────────────
  listContentTemplates(slug: string): Promise<Array<ContentTemplateMeta & { displayName?: string }>>;
  /** Create a collection's template. Passing `html` skips the server's starter
   *  fetch AND saves the template as it is created — that path writes the SOURCE.
   *  Omit it and the server seeds the shared starter, which is what the editor's
   *  `+` button needs. */
  createContentTemplate(slug: string, name: string, html?: string): Promise<{ id: string; sha: string }>;
  /**
   * The template's SOURCE document — the complete HTML with its `<head>` and its
   * `<style>`.
   *
   * Goes through `open`, and the alternatives are NOT interchangeable:
   * `GET templates/content/{id}` carries no html at all, and `by-name/{name}`
   * answers the RENDER body, which has already been stripped of the head and the
   * stylesheet — so a read-modify-write through it would delete the site's
   * styling in silence. `open` also answers the WORKING copy, which is what
   * `writeContentTemplate` overwrites, so a read and its write see the same bytes.
   */
  readContentTemplateSource(slug: string, id: string, layout?: string | null): Promise<string>;
  /** Overwrite the WORKING copy. No CAS: the working copy is a CRDT, so there is
   *  nothing to assert against, and the sha a caller could read describes the
   *  saved copy this does not touch.
   *
   *  With a `layout` it writes THAT shape's working copy. A layout that does not
   *  exist yet has none, so use `createContentLayout` for the first write —
   *  the same split `createContentTemplate` and this function already are. */
  writeContentTemplate(slug: string, id: string, html: string, layout?: string | null): Promise<void>;
  /**
   * WITHOUT a layout this promotes the WHOLE collection — every layout AND its
   * style.css and script.js — and answers with two LISTS. WITH a layout it
   * promotes just that one and answers `{saved: boolean}` as it always did.
   *
   * ⛔ THE TWO SHAPES ARE THE REASON THIS IS A UNION AND NOT A BOOLEAN. The
   * collection save is not atomic — separate storage and database writes behind
   * separate CAS gates — so a PARTIAL save has to be expressible, and a caller
   * that reads `saved` as a boolean gets `[]`, which is TRUTHY: "nothing to
   * save" would report as a successful save, and `failed` would go unread. Every
   * caller must narrow on the shape.
   */
  saveContentTemplate(
    slug: string,
    id: string,
    layout?: string | null
  ): Promise<
    | { saved: string[]; failed: Array<{ key: string; reason: string }> }
    | { saved: boolean; sha?: string }
  >;
  /**
   * With no `layout`, deletes the whole template — every layout with it, since
   * the default layout IS the template's `index.html` and a template without one
   * would leave a page naming no layout with nothing to render. With a `layout`,
   * removes only that shape.
   */
  deleteContentTemplate(slug: string, id: string, layout?: string | null): Promise<void>;
  /** Create one layout from a complete HTML document. Writes the SAVED copy
   *  directly, because a layout that does not exist yet has no working copy —
   *  `createContentTemplate`'s reasoning, one level down. */
  createContentLayout(slug: string, id: string, layout: string, html: string): Promise<void>;

  // ── Dynamic content: a collection's OWN stylesheet and script ────────────
  /**
   * One collection has at most ONE style.css and ONE script.js, applying to
   * every layout it has. Read them, or REPLACE one outright.
   *
   * ⛔ REPLACE, never merge or append — the unit is a whole file, so there is no
   * half of it to reconcile. A caller that means to keep what is there reads
   * first.
   *
   * Why they are not part of a template document: a template is stamped once per
   * RECORD, so a <style> in it repeats its rules N times and a <script> in it
   * RUNS N times. And per-LAYOUT files collide by construction — a layout is
   * created as a byte copy of another, so two of them define the same selectors
   * and page order decides the winner, while two scripts sharing one global
   * scope means an identical top-level `const` stops the second executing.
   *
   * `null` text is an ordinary answer: the collection has no such file.
   */
  readContentAsset(slug: string, id: string, kind: 'style' | 'script'): Promise<string | null>;
  /** Empty text CLEARS it — the page stops linking the file. */
  writeContentAsset(
    slug: string,
    id: string,
    kind: 'style' | 'script',
    text: string
  ): Promise<void>;

  // ── Dynamic content: a record's IMAGES ───────────────────────────────────
  /**
   * Fetch a picture from a public URL into this collection's images, and answer
   * with the pepita address an `{{image:}}` field accepts.
   *
   * The APP does the fetching, never the caller: a caller of this method may be
   * running on someone's own machine, and a fetch there would reach their own
   * network from inside it. The app's fetcher is the one place that guards
   * against private addresses.
   */
  addContentImageFromUrl(slug: string, name: string, url: string): Promise<string>;
  /**
   * A short-lived URL that accepts one file's raw bytes with no other credential.
   *
   * For a caller that HAS a file and cannot pass it through a tool call — a model
   * with a shell beside it. The bytes never touch the model, and the MCP client's
   * own token never leaves the client.
   */
  contentImageUploadTicket(
    slug: string,
    name: string
  ): Promise<{
    uploadUrl: string;
    expiresAt: number;
    maxBytes: number;
    /** ⛔ REQUIRED ON THE UPLOAD, and not a detail: without a non-form
     *  content-type the app's cross-site-form guard answers 403 before the route
     *  is reached. Exempting the route from the guard would be the wrong fix. */
    contentType: string;
    example: string;
  }>;

  // ── Dynamic content: records (the ITEMS) ─────────────────────────────────
  listContentCollections(slug: string): Promise<ContentCollection[]>;
  getContentRecords(
    slug: string,
    name: string,
    opts?: { limit?: number; oldest?: boolean }
  ): Promise<{ records: ContentRecordWire[]; total: number; oldestFirst: boolean }>;
  /** Import many records in ONE atomic request — they all land or none do, so
   *  there is no count of what succeeded to report. Answers the created
   *  `{id, slug}` pairs in input order, which is the only way a caller can
   *  address what it just created: the slug's suffix is minted server-side.
   *
   *  ⛔ RETURNS THE ENVELOPE, not the array. `hasTemplate` is OPTIONAL because this
   *  client talks to whatever `pepita-app` is deployed, and an older one omits
   *  the field — so every consumer must gate on `=== false` and never on
   *  falsiness, or every add against an older server reports a missing layout. */
  addContentRecords(
    slug: string,
    name: string,
    records: unknown[]
  ): Promise<{ records: Array<{ id: string; slug: string }>; hasTemplate?: boolean }>;
  /** Replace one record's data wholesale — not a patch. */
  putContentRecord(slug: string, name: string, id: string, data: unknown): Promise<void>;
  deleteContentRecord(slug: string, name: string, id: string): Promise<void>;
  /** Publish or unpublish one content record. Its own endpoint rather than a
   *  field on the record PUT, so publishing cannot overwrite a concurrent edit
   *  and an ordinary save cannot change who can see the item. */
  setContentRecordLive(slug: string, name: string, id: string, live: boolean): Promise<void>;

  // ── Storage: large public files, not versioned ───────────────────────────
  listStorageFiles(slug: string): Promise<StorageListing>;
  /** A link the person opens to upload files themselves (Storage or videos).
   *  Its id is the only credential, for an hour, for this one site. */
  createUploadRequest(slug: string, body: UploadRequestBody): Promise<UploadRequestTicket>;
  /** Removes the object and the row; the CDN may serve it for up to an hour. */
  deleteStorageFile(slug: string, id: string): Promise<void>;
  /**
   * The signed-in user's balance. USER-level, not per-site: one balance spends
   * across every site they can reach.
   *
   * Already in the units the user sees, as the endpoint presents them. Never
   * re-scale it on the way out.
   */
  getBalance(): Promise<Balance>;
}

/** The server's current state on a template update CAS conflict (409) — a
 *  normal outcome the caller re-plans against, not an error to unwrap. */
export interface TemplateWriteConflict {
  currentContent: string;
  currentSha: string;
  currentSubject: string;
  currentFrom: string;
  currentFromName: string;
  currentToField: string;
  currentReplyTo: string;
}

/** One row of `GET /api/v1/sites/[slug]/data/form`'s collection list — count is summed
 *  across every source (editor/live/preview), so it answers "how many total",
 *  never "how many from this source". A per-source count now comes from
 *  reading `getFormRecords` for that source and counting what filters in
 *  (`filterByBranch`) — there is no separate per-source total in the wire
 *  shape. The list itself is capped at `FORM_COLLECTIONS_CAP` rows.
 *
 *  `lastAt`/`firstAt` are epoch SECONDS, like `FormRecord.createdAt` — render
 *  them with `submittedAtIso`, never by handing the number to `new Date`. */
/** One row of `GET /api/v1/sites/[slug]/data/content`'s collection list. It is a
 *  UNION — a collection with a template and no records is in it, `count: 0` —
 *  deliberately unlike the forms twin, which is records-only. */
export interface ContentCollection {
  /** The TAG — `<pepita-content name>`; never changes. */
  name: string;
  /** What people see. Absent from an older server. */
  displayName?: string;
  count: number;
}

export interface ContentRecordWire {
  id: string;
  data: Record<string, unknown>;
  /** NULL on a row written before records had slugs (there was no backfill).
   *  Do not narrow this: a null-slug record is reachable only by id. */
  slug: string | null;
  /** Published, as opposed to a draft. Carried on the WIRE and
   *  not just in the editor, because every read surface promises it: the publish
   *  tools tell a model to get an item's state from `list_content_records`, and
   *  without this field that instruction is false and "what have I not published
   *  yet" is unanswerable. */
  live: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface FormCollection {
  /** The TAG — the `_form` value; never changes. */
  name: string;
  /** What people see. Absent from an older server. */
  displayName?: string;
  count: number;
  lastAt: number;
  firstAt: number;
}

export interface Balance {
  balanceMicroUsd: number;
}
