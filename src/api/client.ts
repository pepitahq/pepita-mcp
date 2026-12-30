import type { TemplateImageMeta, TemplateMeta } from '../platform/wire';
import type { ContentTemplateMeta } from '../platform/wire';
import type { FormRecordWire } from '../platform/forms';
import { onboardingApi } from './onboarding';
import { ANONYMOUS_KEY_HEADER, CLIENT_IP_HEADER, EXPIRES_HEADER, INTERNAL_SECRET_HEADER, SIGN_IN_REQUIRED, anonymousApi, anonymousPath, signInRequired } from './anonymous';
import { undoHistoryApi, type TreeResponse, type SiteRef, type WorkspaceRef, type ServedPageWire, type SiteOverviewWire, type PepitaApiOptions, type PepitaApi, type TemplateWriteConflict, type ContentCollection, type ContentRecordWire, type FormCollection, type Balance } from './types';
/** The pepita API client: the implementation. */

/** HTTP error carrying the status so callers can special-case (e.g. 401 → login, 409 → conflict). */
export class PepitaHttpError extends Error {
  status: number;
  /** The server's stable machine-readable code, when it sent one.
   *
   *  Clients MUST branch on this and never on `message`: the same failure is
   *  surfaced by the editor and the MCP tools, so a copy edit to the
   *  message would break all three at once — silently, since each would simply
   *  stop recognising a case it used to handle. */
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'PepitaHttpError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Refuses a path with an empty, `.` or `..` segment. Names and ids are
 * percent-encoded into their segment, but `encodeURIComponent` leaves dots
 * alone and URL parsing resolves `..`, so a name of `..` would otherwise turn
 * `/api/v1/sites/s/previews/..` into `/api/v1/sites/s/`: a route no tool offers.
 */
export function refuseDotSegments(path: string): void {
  const segments = path.split('?')[0].split('/').slice(1);
  for (const seg of segments) {
    let s = seg;
    try {
      s = decodeURIComponent(seg);
    } catch {
      // not decodable: not a dot segment either
    }
    if (s === '' || s === '.' || s === '..') {
      throw new PepitaHttpError(400, `"${s}" is not a valid name or id here.`);
    }
  }
}

export function makePepitaApi(opts: PepitaApiOptions): PepitaApi {
  const doFetch = opts.fetchImpl ?? fetch;
  const base = opts.apiBase.replace(/\/+$/, '');
  const enc = (s: string) => encodeURIComponent(s);

  async function raw(path: string, init: RequestInit = {}): Promise<Response> {
    refuseDotSegments(path);
    const headers = new Headers(init.headers);
    const anon = opts.anonymous;
    if (anon) {
      // A site built before sign-in: the anonymous route, or a refusal the
      // model reads as "sign in first" (api/anonymous.ts). Never a token.
      const routed = anonymousPath(init.method ?? 'GET', path);
      if (!routed) {
        if (anon.seen) anon.seen.code = SIGN_IN_REQUIRED;
        throw signInRequired();
      }
      path = routed;
      headers.set(INTERNAL_SECRET_HEADER, anon.secret);
      headers.set(CLIENT_IP_HEADER, anon.ip);
      if (anon.key) headers.set(ANONYMOUS_KEY_HEADER, anon.key);
    } else if (opts.token) {
      headers.set('authorization', `Bearer ${opts.token}`);
    }
    /**
     * ⛔ `Accept: application/json`, AND THIS IS THE HEADER THAT DECIDES WHETHER
     * A MESSAGE ARRIVES AT ALL.
     *
     * SvelteKit's `error()` negotiates on `Accept`. With it, the body is
     * `{"message":"…"}`; WITHOUT it, SvelteKit renders its full HTML error page
     * and puts the message in a `<title>` and an `<h1>`. Without the header every
     * 4xx and 5xx arrives as a wrapped HTML document — `httpError`'s `JSON.parse`
     * fails on it and falls back to the composed `verb → status <!doctype html>…`,
     * which is what a model then reads. `application/json` answers
     * `{"message":"not signed in"}`; an absent header and `text/html` both answer
     * the page. The wildcard Accept that curl sends by default also gets JSON,
     * which is why this is easy to miss from a terminal.
     *
     * Defaulted here rather than at the call sites, for the reason the
     * content-type default below states: one source of truth, and the mistake
     * becomes unrepresentable rather than merely detectable. An explicit `Accept`
     * still wins, since nothing here overwrites a header the caller set.
     */
    if (!headers.has('accept')) headers.set('accept', 'application/json');
    // A STRING body with no content-type is sent as `text/plain`, and the app's
    // CSRF rule treats exactly three types as a form submission —
    // x-www-form-urlencoded, multipart/form-data and text/plain. So a caller who
    // forgets the header does not get a 400 about the body: it gets
    // `403 Cross-site POST requests are forbidden`, which names a cross-site
    // request nobody sent and sends the reader looking at Origin headers and the
    // MCP worker instead.
    //
    // Defaulted HERE rather than guarded by a test, because every STRING body this
    // client sends is JSON (the one binary body, an image upload, is bytes and is
    // deliberately left alone — it is not a form type either): the mistake is
    // unrepresentable rather than merely detectable, and this is the SINGLE
    // source of truth — the call sites don't repeat it. An explicit header still
    // wins, since `new Headers` keeps whatever the caller set.
    if (typeof init.body === 'string' && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    // A redirect is never followed: every call names its route exactly, and a
    // followed redirect would run a route the caller didn't name.
    const res = await doFetch(`${base}${path}`, { redirect: 'manual', ...init, headers });
    const expires = anon ? Number(res.headers.get(EXPIRES_HEADER)) : NaN;
    if (anon?.seen && Number.isFinite(expires) && expires > 0) anon.seen.expiresAt = expires;
    // The refusal's code, for the tool layer: a tool's own catch keeps only the
    // message, and "the switch is off", "claimed" and "expired" each need their
    // own answer (mcp/anonymous.ts).
    if (anon?.seen && !res.ok) {
      const body = (await res.clone().json().catch(() => null)) as { code?: unknown } | null;
      if (typeof body?.code === 'string') anon.seen.code = body.code;
    }
    return res;
  }
  /**
   * ⛔ THE SERVER'S OWN WORDS, SHARED by `json()` and every `raw()` caller below.
   *
   * A caller that composes its own message instead delivers
   * `write /index.html → 400 {"message":"Use \"index.html\" …"}`: the app's
   * carefully worded refusal wrapped in a status code and a JSON blob. A message
   * is only the feature if it survives delivery.
   */
  async function httpError(res: Response, fallbackVerb: string): Promise<PepitaHttpError> {
    const text = await res.text();
    let message = `${fallbackVerb} → ${res.status} ${text}`;
    let code: string | undefined;
    try {
      const body = JSON.parse(text) as { message?: unknown; code?: unknown };
      if (typeof body?.message === 'string') message = body.message;
      if (typeof body?.code === 'string') code = body.code;
    } catch {
      // not JSON — keep the composed message
    }
    return new PepitaHttpError(res.status, message, code);
  }

  async function json<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await raw(path, init);
    if (!res.ok) {
      // Read the body ONCE, and prefer the server's own words. SvelteKit's
      // `error()` answers JSON carrying `{ message, code }`; a proxy's 502 page
      // is plain text, so fall back rather than swallowing it. The message is
      // passed through verbatim by every surface — it is the only place an
      // instruction like "download the raw JSON" reaches the user.
      throw await httpError(res, `${init?.method ?? 'GET'} ${path}`);
    }
    return (await res.json()) as T;
  }

  return {
    ...undoHistoryApi(raw, httpError),
    ...anonymousApi(json),
    raw,
    json,
    ...onboardingApi(json),
    listSites: async () => (await json<{ sites: SiteRef[] }>('/api/v1/sites')).sites,
    buildingGuide: async (topic) => {
      // Plain text on success. The default JSON Accept stays, so an error still
      // arrives as `{ message }` rather than an HTML page.
      const res = await raw(`/api/v1/mcp/guide/${enc(topic)}`);
      if (!res.ok) throw await httpError(res, `GET guide ${topic}`);
      return await res.text();
    },
    listWorkspaces: async () => (await json<{ workspaces: WorkspaceRef[] }>('/api/v1/workspaces')).workspaces,
    createSite(name, opts) {
      // draftUrl only exists on pre-redesign servers (previews are minted on
      // demand). Omitted flags and workspace stay out of the body (undefined is
      // dropped) so the server decides: its defaults, and the workspace or 400
      // `workspace_required`. Analytics is not sendable: it is mandatory.
      return json<Awaited<ReturnType<PepitaApi['createSite']>>>('/api/v1/sites', {
        method: 'POST',
        body: JSON.stringify({ name, embeddable: opts?.embeddable, aiVisible: opts?.aiVisible, workspaceId: opts?.workspaceId })
      });
    },
    renameSite(slug, name) {
      return json<{ slug: string; name: string }>(`/api/v1/sites/${enc(slug)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name })
      });
    },
    createCollection(slug, kind, name) {
      return json<{ tag: string; name: string }>(`/api/v1/sites/${enc(slug)}/collections`, {
        method: 'POST',
        body: JSON.stringify({ kind, name })
      });
    },
    renameCollection(slug, tag, name) {
      return json<{ tag: string; name: string }>(`/api/v1/sites/${enc(slug)}/collections/${enc(tag)}`, {
        method: 'PUT',
        body: JSON.stringify({ name })
      });
    },
    async getBalance() {
      // The endpoint returns the whole billing view (payment history, recent AI
      // turns); a caller asking "what have I got left?" wants one field, so
      // narrow here rather than leaking the rest into every consumer.
      const body = await json<{ ai: Balance }>('/api/v1/me/billing');
      return { balanceMicroUsd: body.ai.balanceMicroUsd };
    },
    getTree(slug, branch) {
      // No branch = the working copy (the live editor state), served from the
      // store. `main` = the published site; any other value = that preview.
      // We send NO ?branch= param for the working copy — never the retired
      // `develop` branch, which no longer exists.
      const qs = branch ? `?branch=${enc(branch)}` : '';
      return json<TreeResponse>(`/api/v1/sites/${enc(slug)}/tree${qs}`);
    },
    async writeFile(slug, path, content, encoding, expectedSha) {
      // The FIELD's presence is the switch, not its value — the route reads
      // `hasOwnProperty('expectedSha')`, so spreading it in only when the caller
      // supplied one is what keeps every existing call a blind overwrite.
      const res = await raw(`/api/v1/sites/${enc(slug)}/draft/write`, {
        method: 'POST',
        body: JSON.stringify({
          path,
          content,
          encoding,
          ...(expectedSha === undefined ? {} : { expectedSha })
        })
      });
      if (!res.ok) throw await httpError(res, `write ${path}`);
    },
    async deleteFile(slug, path) {
      const res = await raw(`/api/v1/sites/${enc(slug)}/draft/delete`, {
        method: 'POST',
        body: JSON.stringify({ path })
      });
      if (!res.ok) throw await httpError(res, `delete ${path}`);
    },
    publish(slug) {
      return json<{ productionUrl: string }>(`/api/v1/sites/${enc(slug)}/publish`, { method: 'POST' });
    },
    createPreview(slug) {
      return json<{ name: string; url: string; sha: string }>(`/api/v1/sites/${enc(slug)}/previews`, {
        method: 'POST'
      });
    },
    async listPreviews(slug) {
      return (
        await json<{ previews: Array<{ name: string; url: string; sha: string; createdAt: number }> }>(
          `/api/v1/sites/${enc(slug)}/previews`
        )
      ).previews;
    },
    updatePreview(slug, name) {
      return json<{ name: string; url: string; sha: string }>(
        `/api/v1/sites/${enc(slug)}/previews/${enc(name)}`,
        { method: 'POST' }
      );
    },
    async deletePreview(slug, name) {
      const res = await raw(`/api/v1/sites/${enc(slug)}/previews/${enc(name)}`, { method: 'DELETE' });
      if (!res.ok) throw await httpError(res, `delete preview ${name}`);
    },
    servedPage(slug, path, state) {
      const q = new URLSearchParams({ path });
      if (state && state !== 'working') q.set('state', state);
      return json<ServedPageWire>(`/api/v1/sites/${enc(slug)}/served?${q}`);
    },
    siteOverview(slug) {
      return json<SiteOverviewWire>(`/api/v1/sites/${enc(slug)}/overview`);
    },
    async listFormCollections(slug) {
      return (await json<{ collections: FormCollection[] }>(`/api/v1/sites/${enc(slug)}/data/form`))
        .collections;
    },
    getFormRecords(slug, name) {
      // No parameters at all. The endpoint returns the WHOLE collection — every
      // source, every record — because ingest caps a form at 10 000 records of
      // 1000 characters, so callers filter by source with `filterByBranch`
      // instead of asking the server to.
      return json<{ fields: string[]; records: FormRecordWire[] }>(
        `/api/v1/sites/${enc(slug)}/data/form/${enc(name)}`
      );
    },
    async exportFormRecords(slug, name, opts) {
      const q = new URLSearchParams({ format: opts.format });
      if (opts.branch) q.set('branch', opts.branch);
      const res = await raw(`/api/v1/sites/${enc(slug)}/data/form/${enc(name)}/export?${q}`);
      // ⛔ `httpError` rather than a composed string, and `code` is the reason
      // rather than tidiness: this route's `form_fields_too_wide` is the one
      // refusal a caller is documented to branch on by CODE (the message is copy
      // and may be reworded), and a hand-composed message leaves
      // `PepitaHttpError.code` permanently undefined. No tool calls this today;
      // it is kept correct so the next caller doesn't inherit a trap.
      if (!res.ok) throw await httpError(res, 'GET export');
      return {
        bytes: new Uint8Array(await res.arrayBuffer()),
        truncated: res.headers.get('X-Pepita-Truncated') === 'true'
      };
    },
    async listTemplates(slug) {
      return (await json<{ templates: TemplateMeta[] }>(`/api/v1/sites/${enc(slug)}/templates/email`)).templates;
    },
    readTemplate(slug, id) {
      return json<TemplateMeta & { html: string }>(`/api/v1/sites/${enc(slug)}/templates/email/${enc(id)}`);
    },
    createTemplate(slug, name, html) {
      return json(`/api/v1/sites/${enc(slug)}/templates/email`, {
        method: 'POST',
        body: JSON.stringify(html === undefined ? { name } : { name, html })
      });
    },
    async updateTemplate(slug, id, body) {
      // A 409 is a NORMAL outcome (CAS conflict) carrying the server's current
      // state so the caller can re-plan — resolve it, don't throw it.
      const res = await raw(`/api/v1/sites/${enc(slug)}/templates/email/${enc(id)}`, {
        method: 'PUT',
        body: JSON.stringify(body)
      });
      if (res.status === 409) return { ok: false, conflict: (await res.json()) as TemplateWriteConflict };
      if (!res.ok) throw await httpError(res, `PUT templates/${id}`);
      return { ok: true, sha: ((await res.json()) as { sha: string }).sha };
    },
    async saveTemplate(slug, id) {
      const res = await raw(`/api/v1/sites/${enc(slug)}/templates/email/${enc(id)}/save`, { method: 'POST' });
      if (res.ok) return { ok: true };
      const body = (await res.json().catch(() => null)) as { message?: string; code?: string } | null;
      const message = body?.message ?? `save → ${res.status}`;
      // A role refusal throws like every call's. A 409 is nothing to
      // save (benign) or a lost race: only the route's wording tells, not the STATUS.
      if (body?.code === 'permission_denied') throw new PepitaHttpError(res.status, message, body.code);
      if (res.status === 409 && message.includes('nothing to save')) {
        return { ok: false, reason: 'nothing-to-save' };
      }
      return { ok: false, reason: message };
    },
    async deleteTemplate(slug, id) {
      await json(`/api/v1/sites/${enc(slug)}/templates/email/${enc(id)}`, { method: 'DELETE' });
    },
    async templateImages(slug, id) {
      return (
        await json<{ images: TemplateImageMeta[] }>(
          `/api/v1/sites/${enc(slug)}/templates/email/${enc(id)}/images`
        )
      ).images;
    },
    uploadTemplateImage(slug, id, name, bytes) {
      return json<TemplateImageMeta>(`/api/v1/sites/${enc(slug)}/templates/email/${enc(id)}/images`, {
        method: 'POST',
        headers: { 'X-Pepita-Image-Name': name },
        body: bytes
      });
    },
    async removeTemplateImage(slug, id, name) {
      // DELETE answers 204 with no body — nothing for `json()` to parse — so
      // check the status by hand, same shape as deletePreview above.
      const res = await raw(
        `/api/v1/sites/${enc(slug)}/templates/email/${enc(id)}/images/${enc(name)}`,
        { method: 'DELETE' }
      );
      // The refusals behind this route are written for a person to read ("SVG is
      // not supported in email…"), so the server's own `message` is what has to
      // arrive — through `httpError`, like every throwing caller in this file.
      if (!res.ok) throw await httpError(res, 'delete image');
    },

    // ── Dynamic content: templates ─────────────────────────────────────────
    async listContentTemplates(slug) {
      return (await json<{ templates: Array<ContentTemplateMeta & { displayName?: string }> }>(`/api/v1/sites/${enc(slug)}/templates/content`))
        .templates;
    },
    createContentTemplate(slug, name, html) {
      // `html` stays OUT of the body when absent — JSON.stringify drops an
      // undefined value, and the server's "no html means seed the starter" branch
      // reads an ABSENT key, not an empty string.
      return json<{ id: string; sha: string }>(`/api/v1/sites/${enc(slug)}/templates/content`, {
        method: 'POST',
        body: JSON.stringify({ name, html })
      });
    },
    async readContentTemplateSource(slug, id, layout) {
      // ⛔ THROUGH `open`, for the layout too. `by-name` answers the RENDER body,
      // already stripped of its head and its stylesheet, so a read-modify-write
      // through it deletes the site's styling in silence.
      const res = await json<{ ok: boolean; html: string }>(
        layout
          ? `/api/v1/sites/${enc(slug)}/templates/content/${enc(id)}/variants/${enc(layout)}/open`
          : `/api/v1/sites/${enc(slug)}/templates/content/${enc(id)}/open`,
        { method: 'POST' }
      );
      return res.html;
    },
    async writeContentTemplate(slug, id, html, layout) {
      await json<{ ok: true }>(
        layout
          ? `/api/v1/sites/${enc(slug)}/templates/content/${enc(id)}/variants/${enc(layout)}`
          : `/api/v1/sites/${enc(slug)}/templates/content/${enc(id)}`,
        { method: 'PUT', body: JSON.stringify({ html }) }
      );
    },
    saveContentTemplate(slug, id, layout) {
      return json<{ saved: boolean; sha?: string }>(
        layout
          ? `/api/v1/sites/${enc(slug)}/templates/content/${enc(id)}/variants/${enc(layout)}/save`
          : `/api/v1/sites/${enc(slug)}/templates/content/${enc(id)}/save`,
        { method: 'POST' }
      );
    },
    async deleteContentTemplate(slug, id, layout) {
      await json<{ ok: true }>(
        layout
          ? `/api/v1/sites/${enc(slug)}/templates/content/${enc(id)}/variants/${enc(layout)}`
          : `/api/v1/sites/${enc(slug)}/templates/content/${enc(id)}`,
        { method: 'DELETE' }
      );
    },
    async readContentAsset(slug, id, kind) {
      return (
        await json<{ text: string | null }>(
          `/api/v1/sites/${enc(slug)}/templates/content/${enc(id)}/assets/${enc(kind)}`
        )
      ).text;
    },
    async writeContentAsset(slug, id, kind, text) {
      await json<{ ok: true }>(
        `/api/v1/sites/${enc(slug)}/templates/content/${enc(id)}/assets/${enc(kind)}`,
        {
          method: 'PUT',
          // ⛔ NOT a form content-type — `isForbiddenCrossSiteRequest` refuses those
          // before any auth runs, and names a form submission nobody sent (see
          // the content-type note in `raw()`). The body is a whole file, not a
          // JSON envelope.
          headers: { 'Content-Type': 'application/octet-stream' },
          body: text
        }
      );
    },
    async createContentLayout(slug, id, layout, html) {
      await json<{ ok: true; variant: string }>(
        `/api/v1/sites/${enc(slug)}/templates/content/${enc(id)}/variants`,
        { method: 'POST', body: JSON.stringify({ variant: layout, html }) }
      );
    },
    async addContentImageFromUrl(slug, name, url) {
      const res = await json<{ url: string }>(
        `/api/v1/sites/${enc(slug)}/data/content/${enc(name)}/images`,
        {
          // The JSON content-type is what selects the URL branch on that route —
          // it does not sniff the body, because a picture's first bytes are
          // arbitrary and could open with a brace.
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url })
        }
      );
      return res.url;
    },
    contentImageUploadTicket(slug, name) {
      return json<{
        uploadUrl: string;
        expiresAt: number;
        maxBytes: number;
        contentType: string;
        example: string;
      }>(
        `/api/v1/sites/${enc(slug)}/data/content/${enc(name)}/images/upload-url`,
        { method: 'POST' }
      );
    },

    // ── Dynamic content: records ───────────────────────────────────────────
    async listContentCollections(slug) {
      return (await json<{ collections: ContentCollection[] }>(`/api/v1/sites/${enc(slug)}/data/content`))
        .collections;
    },
    getContentRecords(slug, name, opts) {
      // Absent options stay OUT of the query string, so the route's own defaults
      // (CONTENT_EXPAND_MAX_ITEMS, newest-first) apply and are stated once, on the
      // server, rather than restated here where they could drift.
      const q = new URLSearchParams();
      if (opts?.limit !== undefined) q.set('limit', String(opts.limit));
      if (opts?.oldest) q.set('oldest', '1');
      const qs = q.toString();
      return json<{ records: ContentRecordWire[]; total: number; oldestFirst: boolean }>(
        `/api/v1/sites/${enc(slug)}/data/content/${enc(name)}${qs ? `?${qs}` : ''}`
      );
    },
    async addContentRecords(slug, name, records) {
      return await json<{ records: Array<{ id: string; slug: string }>; hasTemplate?: boolean }>(
        `/api/v1/sites/${enc(slug)}/data/content/${enc(name)}/batch`,
        {
          method: 'POST',
          body: JSON.stringify({ records })
        }
      );
    },
    async putContentRecord(slug, name, id, data) {
      await json<{ ok: true }>(`/api/v1/sites/${enc(slug)}/data/content/${enc(name)}/${enc(id)}`, {
        method: 'PUT',
        body: JSON.stringify({ data })
      });
    },
    async deleteContentRecord(slug, name, id) {
      await json<{ ok: true }>(`/api/v1/sites/${enc(slug)}/data/content/${enc(name)}/${enc(id)}`, {
        method: 'DELETE'
      });
    },
    async setContentRecordLive(slug, name, id, live) {
      await json<{ ok: true }>(
        `/api/v1/sites/${enc(slug)}/data/content/${enc(name)}/${enc(id)}/live`,
        { method: 'POST', body: JSON.stringify({ live }) }
      );
    },
    // ── Storage ────────────────────────────────────────────────────────────
    listStorageFiles(slug) {
      return json(`/api/v1/sites/${enc(slug)}/storage`);
    },
    createUploadRequest(slug, body) {
      return json(`/api/v1/sites/${enc(slug)}/upload-requests`, { method: 'POST', body: JSON.stringify(body) });
    },
    async deleteStorageFile(slug, id) {
      const res = await raw(`/api/v1/sites/${enc(slug)}/storage/${enc(id)}`, { method: 'DELETE' });
      if (!res.ok) throw await httpError(res, `delete storage file ${id}`);
    }
  };
}

/**
 * Narrow one `saveContentTemplate` answer into the one thing every caller asks:
 * did anything move, and what could not.
 *
 * ⛔ EXPORTED AND SHARED because a caller reading `saved` as a BOOLEAN gets it
 * wrong for a collection save — `[]` is truthy, so "nothing to save" reports
 * as saved and `failed` goes unread. One narrowing for every caller.
 */
export function readContentSaveResult(res: {
  /** The union's discriminant in practice: a LIST from a collection save, a
   *  BOOLEAN from a single layout's. Taken as one shape rather than the method's
   *  union, because `Array.isArray` narrows the VALUE and not the object around
   *  it — so the union form would need a cast to reach `failed`, which is a
   *  second claim about the shape in a function whose whole job is the first. */
  saved: string[] | boolean;
  failed?: Array<{ key: string; reason: string }>;
}): { changed: number | boolean; failed: Array<{ key: string; reason: string }> } {
  if (Array.isArray(res.saved)) return { changed: res.saved.length, failed: res.failed ?? [] };
  return { changed: res.saved, failed: [] };
}
