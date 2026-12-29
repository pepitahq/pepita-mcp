import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ASK_MAX_CHARS,
  MAX_REQUEST_SLOTS,
  SLOT_LABEL_MAX_CHARS,
  STORAGE_MAX_FILE_BYTES,
  WORKTREE_PER_FILE_BYTES,
  formatBytes,
  type PepitaApi,
  type StorageListing,
  type UploadRequestBody,
  type UploadRequestTicket
} from '../../platform';
import { UPLOAD_UI_URI } from '../apps/upload-embed.js';
import { ok, failed, type ToolResult } from './result.js';

/**
 * STORAGE: large public files.
 *
 * A Storage file is not a site file: it lives on the CDN at a permanent public
 * address, up to `STORAGE_MAX_FILE_BYTES`, outside Publish, preview links and
 * History. So the tools are list, delete, and a LINK the person opens to upload —
 * never an upload through a tool call, because a file's bytes cannot travel
 * through one. A model with a shell beside it uploads through the same link's
 * route itself, and the bytes still never pass through the model.
 */

const MAX = formatBytes(STORAGE_MAX_FILE_BYTES);

export function formatStorageListing(l: StorageListing): string {
  const used = formatBytes(l.usage.usedBytes);
  const usage =
    l.usage.limitBytes === null
      ? `Storage: ${used} used (no limit).`
      : `Storage: ${used} of ${formatBytes(l.usage.limitBytes)} used.`;
  if (l.files.length === 0) return `No files in Storage yet.\n${usage}`;
  const rows = l.files.map((f) =>
    [`${f.id}  ${f.name}  ${formatBytes(f.size)}  ${f.contentType}`, `  address: ${f.url}`].join('\n')
  );
  return [
    ...rows,
    usage,
    'Link a file by its address exactly as listed. It is public, and it is not a site file.'
  ].join('\n');
}

/** The command for a model that can run commands. Storage only: videos
 *  need a streaming hash and a multipart upload that only the page has. */
function shellSteps(t: UploadRequestTicket, hasSlots: boolean): string[] {
  const query = hasSlots ? 'name=FILE_NAME&slot=0' : 'name=FILE_NAME';
  return [
    'If you can run commands and the file is on this machine, upload it yourself instead (the bytes never pass through this chat), one command per file:',
    `curl -sS -X PUT --data-binary @FILE -H 'Content-Type: application/octet-stream' "${t.apiBase}/files?${query}"`,
    'FILE_NAME is the name the file gets, URL-encoded (a space is %20).',
    hasSlots
      ? '"slot" is the 0-based number of the requested file this one is (this link was made with slots).'
      : 'Send no "slot": it is only for links made with slots.',
    "The reply's file.url is the file's public address.",
    // Said in words because a model writing its own command reaches for
    // `--data-binary` alone, which makes curl send a FORM content-type. The
    // upload-request routes are exempt from the cross-site guard, so that would
    // still be accepted; the stored type is set by the server either way. The
    // header is asked for so the request says what it is, and so the same
    // command keeps working against a guarded route.
    "Send it as Content-Type: application/octet-stream, as shown; the file's stored type comes from its name, not from this header.",
    `One file is at most ${MAX}.`
  ];
}

export function uploadLinkReply(t: UploadRequestTicket, hasSlots: boolean): ToolResult {
  const videos = t.target === 'videos';
  const lines = [
    `Give this link to the person you are working with, as a clickable link: ${t.url}`,
    `It opens a page where they drop the ${videos ? 'video(s)' : 'file(s)'}. It works for an hour, also on a phone, and needs no sign-in, so give it to them only.`,
    ''
  ];
  if (videos) {
    lines.push(
      // No price and no vendor here. The page shows the rate and the balance.
      'BEFORE they upload, tell them that videos are charged per minute of video from the workspace owner\'s pepita balance, and that the page shows the rate and the credit available before anything is charged.',
      'Only MP4, MOV and M4V are accepted. When they are done, call list_videos: a new video is processing for a few minutes before its videoUrl appears.',
      'Videos go through the page only; there is no command-line route for them.'
    );
  } else {
    lines.push(
      'When they are done, call list_storage_files for each file\'s address and link it from the page by that address.',
      '',
      ...shellSteps(t, hasSlots)
    );
  }
  return {
    content: [{ type: 'text', text: lines.join('\n') }],
    structuredContent: {
      requestId: t.id,
      url: t.url,
      apiBase: t.apiBase,
      target: t.target,
      expiresAt: t.expiresAt
    },
    _meta: { ui: { resourceUri: UPLOAD_UI_URI } }
  };
}

export function registerStorageTools(server: McpServer, client: PepitaApi): void {
  server.registerTool(
    'list_storage_files',
    {
      title: 'List Storage files',
      description:
        "List the files in a pepita site's Storage: large public files (PDFs, zips, audio, big " +
        `photos, up to ${MAX} each) that live at a permanent public address, NOT in the site files. ` +
        'Each comes with its id, name, size, type and address, plus how much Storage is used. ' +
        'Link a file from a page by its address, exactly as listed. Storage is not versioned: a ' +
        'file is there from the moment its upload finishes, and publishing does not touch it. ' +
        'Docs: https://pepita.dev/developers/#list_storage_files',
      inputSchema: { slug: z.string().describe('the site slug') },
      annotations: { title: 'List Storage files', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug }) => {
      try {
        return ok(formatStorageListing(await client.listStorageFiles(slug)));
      } catch (e) {
        return failed('list_storage_files', e);
      }
    }
  );

  server.registerTool(
    'create_upload_link',
    {
      title: 'Create upload link',
      description:
        'Make a link the person you are working with opens to upload files themselves, into the ' +
        "site's Storage (the default) or its videos. Use it whenever they have a file you need: a " +
        'price list PDF, a press kit, a podcast episode, a video. A file cannot travel through this ' +
        `chat. Use Storage instead of site files for anything over ${formatBytes(WORKTREE_PER_FILE_BYTES)} (up to ${MAX} per file). ` +
        '`ask` is one sentence shown on the page; `slots` names each file you need, optionally with ' +
        'its accepted extensions. The link works for an hour and takes up to 10 files. For videos, ' +
        'they are charged per minute from the workspace owner\'s balance: tell them before they upload. ' +
        'Docs: https://pepita.dev/developers/#create_upload_link',
      inputSchema: {
        slug: z.string().describe('the site slug'),
        to: z
          .enum(['storage', 'videos'])
          .optional()
          .describe('where the files go: "storage" (default) for any large public file, "videos" for video'),
        ask: z
          .string()
          .max(ASK_MAX_CHARS)
          .optional()
          .describe('one sentence for the page, e.g. "The 2026 price list, as a PDF"'),
        slots: z
          .array(
            z.object({
              label: z.string().max(SLOT_LABEL_MAX_CHARS).describe('what this file is, e.g. "Price list"'),
              accept: z
                .array(z.string())
                .max(10)
                .optional()
                .describe('accepted extensions without the dot, e.g. ["pdf"]')
            })
          )
          .max(MAX_REQUEST_SLOTS)
          .optional()
          .describe('one entry per file you need; leave out to take any files, up to 10')
      },
      // ⛔ It mints a credential (the link), so it is a write, but it changes
      // nothing on the site: not destructive.
      annotations: { title: 'Create upload link', readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      // MCP Apps: a host that supports them renders this resource with the result.
      _meta: { ui: { resourceUri: UPLOAD_UI_URI } }
    },
    async ({ slug, to, ask, slots }) => {
      try {
        const body: UploadRequestBody = { target: to ?? 'storage', ask, slots };
        const t = await client.createUploadRequest(slug, body);
        return uploadLinkReply(t, Boolean(slots && slots.length > 0));
      } catch (e) {
        return failed('create_upload_link', e);
      }
    }
  );

  server.registerTool(
    'delete_storage_file',
    {
      title: 'Delete Storage file',
      description:
        'Permanently delete a file from a pepita site\'s Storage, by the id from list_storage_files. ' +
        'Storage is not versioned: restoring a site version will not bring it back, and every link ' +
        'to its address breaks. A deleted file may still be served from cache for up to an hour. ' +
        'Docs: https://pepita.dev/developers/#delete_storage_file',
      inputSchema: { slug: z.string(), id: z.string().describe('the file id from list_storage_files') },
      annotations: { title: 'Delete Storage file', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async ({ slug, id }) => {
      try {
        await client.deleteStorageFile(slug, id);
        return ok(
          `Storage file ${id} deleted. Links to it stop working, though a cached copy may still be served for up to an hour.`
        );
      } catch (e) {
        return failed('delete_storage_file', e);
      }
    }
  );
}
