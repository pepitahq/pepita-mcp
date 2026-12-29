import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  redirectsWriteNote,
  type PepitaApi
} from '../../platform';
import { ok, fail, failed, refused } from './result.js';

export function registerFileTools(server: McpServer, client: PepitaApi): void {
  server.registerTool(
    'list_site_files',
    {
      title: 'List files',
      description:
        'List the file paths that make up a pepita website (in the cloud, NOT on the local disk). ' +
        'Reads the working copy by default; state "live" lists the published site, or pass a ' +
        '"preview" name (from list_previews) to list a specific preview link. ' +
        'Docs: https://pepita.dev/developers/#list_site_files',
      inputSchema: {
        slug: z.string(),
        state: z.enum(['unsaved', 'live']).optional(),
        preview: z.string().optional().describe('a preview name from list_previews')
      },
      annotations: { title: 'List files', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, state, preview }) => {
      try {
        const branch = preview ? preview : state === 'live' ? 'main' : undefined;
        const t = await client.getTree(slug, branch);
        const paths = t.files.map((f) => f.path).sort();
        return ok(paths.join('\n') || '(no files)');
      } catch (e) {
        return failed('list_site_files', e);
      }
    }
  );

  server.registerTool(
    'read_site_file',
    {
      title: 'Read file',
      description:
        'Read a text file from a pepita website (fetched from the cloud, NOT the local filesystem — ' +
        'use this, not the Read tool, to see a pepita site\'s source). Reads the working copy by ' +
        'default; state "live" reads the published file, or pass a "preview" name (from ' +
        'list_previews) to read from a specific preview link. Returns the content sha so a later ' +
        'write can detect conflicts. Docs: https://pepita.dev/developers/#read_site_file',
      inputSchema: {
        slug: z.string(),
        path: z.string().describe('the file path, relative to the site root — "index.html", "assets/style.css". A leading slash makes it a URL rather than a file path, so nothing new is written that way — but a file already stored at such a path is still readable and deletable at exactly that path'),
        state: z.enum(['unsaved', 'live']).optional(),
        preview: z.string().optional().describe('a preview name from list_previews')
      },
      annotations: { title: 'Read file', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, path, state, preview }) => {
      try {
        const branch = preview ? preview : state === 'live' ? 'main' : undefined;
        const t = await client.getTree(slug, branch);
        const file = t.files.find((f) => f.path === path);
        if (!file) return fail(`not found: ${path}`);
        if (file.encoding !== 'utf-8') return fail(`binary file (${path}) — not readable as text`);
        return ok(`sha: ${file.sha}\n\n${file.content}`);
      } catch (e) {
        return failed('read_site_file', e);
      }
    }
  );

  server.registerTool(
    'write_site_file',
    {
      title: 'Write file',
      description:
        "Create or overwrite a TEXT file in a pepita website's cloud working copy — use this (NOT the " +
        'local Write tool) to edit the user\'s site / landing-page copy. It becomes public when you ' +
        '`publish_site` (→ live) or push it to a preview link (`create_preview` / `update_preview`). ' +
        'Docs: https://pepita.dev/developers/#write_site_file',
      inputSchema: {
        slug: z.string(),
        path: z.string().describe('the file path, relative to the site root — "index.html", "assets/style.css". Never a leading slash: that is a URL, not a file path. A write carrying one is turned down, and the reply names the corrected path'),
        content: z.string()
      },
      annotations: { title: 'Write file', readOnlyHint: false, destructiveHint: true, openWorldHint: false }
    },
    async ({ slug, path, content }) => {
      try {
        await client.writeFile(slug, path, content, 'utf-8');
        // The one moment the writer can still fix a broken redirect line — at
        // publish time nobody is listening. '' for every other file.
        const note = redirectsWriteNote(path, content);
        return ok(
          `Wrote ${path}. Publish to go live, or create/update a preview to share it.${note ? `\n${note}` : ''}`
        );
      } catch (e) {
        return failed('write_site_file', e);
      }
    }
  );

  /**
   * ⛔ THE SPLICE HAPPENS HERE, NOT IN THE APP, and that is the whole design.
   *
   * The constraint this exists to remove is the MODEL's output budget, not the
   * HTTP payload: `write_site_file` takes whole content, so changing two lines of
   * a 600-line page means writing all 600 out — slow, and past a certain size the
   * call truncates mid-stream and lands a half file. Read-splice-write moves the
   * whole-file traffic to a machine-to-machine hop that costs no tokens at all,
   * so the model sends only the snippet. No new route is needed for it, which is
   * why this is a client-side tool rather than an endpoint.
   *
   * A CHAR OFFSET + LENGTH is the obvious alternative and is worse for a reason
   * worth recording: an offset is only meaningful against the exact bytes the
   * caller last read, so it needs an out-of-band guard to be safe at all, and
   * when it is wrong it splices SILENTLY into the wrong place. A snippet carries
   * its own guard — it either matches once or the edit is refused — and the
   * failure is a message rather than a corrupted file.
   *
   * pepita's built-in editor AI has this as `search_replace`; the name diverges
   * DELIBERATELY. That surface talks to one model inside
   * pepita's own editor, while this one sits beside a model's NATIVE file tools,
   * and a bare `search_replace` is exactly the name that gets confused with them —
   * the same reasoning that made every tool here `*_site_file` rather than
   * `read_file`.
   */
  server.registerTool(
    'edit_site_file',
    {
      title: 'Edit file',
      description:
        'Change PART of a text file on a pepita website — replace one exact, unique snippet, ' +
        'without resending the whole file. PREFER THIS over write_site_file when editing an ' +
        'existing file, especially a large one: a full rewrite costs the entire file and can be ' +
        'cut off mid-way. Call read_site_file first and copy `old_str` from it exactly — it must ' +
        'match ONE place, so include whole surrounding lines if a short snippet would repeat. ' +
        'An empty `new_str` deletes the snippet. Docs: https://pepita.dev/developers/#edit_site_file',
      inputSchema: {
        slug: z.string(),
        path: z.string().describe('the file path, relative to the site root — "index.html", "assets/style.css". Never a leading slash: that is a URL, not a file path. A write carrying one is turned down, and the reply names the corrected path'),
        old_str: z
          .string()
          .describe('the exact text to replace, copied from read_site_file — must occur exactly once'),
        new_str: z.string().describe('what to put in its place; empty string deletes the snippet')
      },
      annotations: { title: 'Edit file', readOnlyHint: false, destructiveHint: true, openWorldHint: false }
    },
    async ({ slug, path, old_str, new_str }) => {
      try {
        if (old_str.length === 0)
          return fail('edit_site_file: `old_str` must be a non-empty snippet copied from the file.');
        if (old_str === new_str)
          return fail('edit_site_file: `old_str` and `new_str` are identical — nothing to change.');

        const tree = await client.getTree(slug);
        const file = tree.files.find((f) => f.path === path);
        if (!file) return fail(`not found: ${path}`);
        if (file.encoding !== 'utf-8')
          return fail(`binary file (${path}) — edit_site_file only works on text files.`);

        // Counted by splitting rather than a regex, so metacharacters in the
        // snippet cannot change what "occurs once" means.
        const hits = file.content.split(old_str).length - 1;
        if (hits === 0)
          return fail(
            `old_str not found in ${path}. Re-read the file and copy the text exactly — ` +
              'whitespace and indentation count.'
          );
        if (hits > 1)
          return fail(
            `old_str matches ${hits} times in ${path} — it must be unique. Include whole lines ` +
              'above and below it so it matches exactly one place, then retry.'
          );

        // `slice`, not `String.replace`: `$&` and friends in `new_str` are
        // substitution syntax to `replace` and would silently rewrite the text.
        const at = file.content.indexOf(old_str);
        const next = file.content.slice(0, at) + new_str + file.content.slice(at + old_str.length);
        // CAS on the sha just read — the read and the write are two round trips
        // with no lock between them, so this is what stops a collaborator's edit
        // in that window from being reverted by ours.
        await client.writeFile(slug, path, next, 'utf-8', file.sha);
        const note = redirectsWriteNote(path, next);
        return ok(
          `Edited ${path}. Publish to go live, or create/update a preview to share it.${note ? `\n${note}` : ''}`
        );
      } catch (e) {
        const denied = refused('edit_site_file', e);
        if (denied) return denied;
        const msg = (e as Error).message;
        if (msg.includes('409'))
          return fail(
            `${path} changed while this edit was being made. Read it again with read_site_file ` +
              'and reapply the change to the current text.'
          );
        return fail(`edit_site_file failed: ${msg}`);
      }
    }
  );

  server.registerTool(
    'read_served_page',
    {
      title: 'Read a page as served',
      description:
        'What a VISITOR gets for one address on the site — the response, not the file. Use it to ' +
        'CHECK YOUR OWN WORK: read_site_file shows what you wrote, and for a pepita site the two ' +
        'differ enormously — a <pepita-content> tag is one line in the file and every item in the ' +
        'response, a {{placeholder}} is a name in one and a value in the other, and an item\'s own ' +
        'address is in no file at all: it either serves a page or 404s, and only this says which. ' +
        'Reads the UNPUBLISHED working copy by default, so it sees what you just changed. Pass ' +
        'state "live" for the published site, or "preview:<name>" for a preview link. ' +
        'Docs: https://pepita.dev/developers/#read_served_page',
      inputSchema: {
        slug: z.string(),
        path: z
          .string()
          .describe(
            'an address on the site, starting with / — e.g. /blog/my-post. This is a URL and NOT a file path: the file tools take `blog/my-post.html` with no leading slash'
          ),
        state: z
          .string()
          .optional()
          .describe('"working" (default, unpublished), "live", or "preview:<name>"')
      },
      annotations: { title: 'Read a page as served', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, path, state }) => {
      try {
        const r = await client.servedPage(
          slug,
          path,
          state as 'working' | 'live' | `preview:${string}` | undefined
        );
        // A 404 IS AN ANSWER and is returned as a normal result, not an error: the
        // caller asked whether an address serves anything, and "it does not" is
        // what they came for. Reporting it as a failure would have a model retry
        // or apologise instead of fixing the page that is missing.
        if (r.status === 404) {
          return ok(`404 — nothing is served at ${path}. The address has no page behind it.`);
        }
        // ⛔ THE SERVER SAYS WHY, and this must not work it out from the
        // content-type: that would be one rule in two places that deploy
        // separately. `reason` is absent from an older
        // server, where a present body still means 'ok'.
        const kb = Math.round(r.bytes / 1024);
        const type = r.contentType ?? 'unknown type';
        if (r.reason === 'redirect') {
          return ok(
            `${r.status} — this address REDIRECTS to ${r.location ?? '(somewhere unstated)'}. ` +
              'Nothing is served here; the link should point at the destination.'
          );
        }
        if (r.html === null) {
          return ok(
            r.reason === 'not-text'
              ? `${r.status} · ${type} · ${kb} kB — served, and it is not text. Nothing to read ` +
                  'here; the address works.'
              : `${r.status} · ${kb} kB — too large to hand over whole. Ask for a narrower ` +
                  'address, or read the file it comes from.'
          );
        }
        return ok(`${r.status} · ${r.contentType ?? 'unknown type'} · ${r.bytes} bytes\n\n${r.html}`);
      } catch (e) {
        return failed('read_served_page', e);
      }
    }
  );

  server.registerTool(
    'delete_site_file',
    {
      title: 'Delete a site file',
      description:
        'Remove one file from a pepita website. The route, the client method and the editor have ' +
        'always had this; the connector did not, so a file written by mistake — a typo in the ' +
        'path — could only be overwritten, never removed, and stayed in the site forever. Deleting ' +
        'is not publishing: the file leaves the working copy now and leaves the live site when the ' +
        'site is next published. Ask the owner first unless they asked for it in as many words. ' +
        'Docs: https://pepita.dev/developers/#delete_site_file',
      inputSchema: { slug: z.string(), path: z.string().describe('the file path, relative to the site root — "index.html", "assets/style.css". A leading slash makes it a URL rather than a file path, so nothing new is written that way — but a file already stored at such a path is still readable and deletable at exactly that path') },
      annotations: { title: 'Delete a site file', readOnlyHint: false, destructiveHint: true, openWorldHint: false }
    },
    async ({ slug, path }) => {
      try {
        await client.deleteFile(slug, path);
        return ok(
          `Deleted ${path} from the working copy. Publish to remove it from the live site.`
        );
      } catch (e) {
        return failed('delete_site_file', e);
      }
    }
  );
}
