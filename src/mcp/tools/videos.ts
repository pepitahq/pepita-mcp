import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PepitaApi, VideoAsset } from '../../platform';
import { ok, fail, failed, refused, type ToolResult } from './result.js';

const formatDuration = (ms: number): string => {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')} (${ms} ms)`;
};
const formatBytes = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB (${bytes} bytes)`;

/**
 * One asset's block in `list_videos`' output. Exported (and pinned by
 * `video-list.test.ts`) because the guide's `video` topic promises the model
 * this exact surface: the names `videoUrl` / `thumbnailUrl`, a literal `null`
 * for a URL that does not exist yet — so the guide's "never paste null into a
 * tag" rule matches what the model actually reads (a decorative dash would
 * not) — and the measured facts that answer "how long is my video?".
 *
 * Only fields the wire `VideoAsset` really carries are printed, and only when
 * the row has them (a still-processing asset has no duration yet). There is no
 * format/codec column on the asset row, so nothing here claims one.
 */
export function formatVideoAsset(a: VideoAsset): string {
  const lines = [
    `${a.id}  ${a.originalFilename ?? '—'}  [${a.status}]${a.errorMessage ? ` ${a.errorMessage}` : ''}`,
    `  videoUrl:     ${a.masterUrl ?? 'null'}`,
    `  thumbnailUrl: ${a.posterUrl ?? 'null'}`
  ];
  if (a.durationMs !== null) lines.push(`  duration:     ${formatDuration(a.durationMs)}`);
  if (a.sizeBytes !== null) lines.push(`  size:         ${formatBytes(a.sizeBytes)}`);
  if (a.width !== null && a.height !== null) lines.push(`  dimensions:   ${a.width}×${a.height}`);
  return lines.join('\n');
}

export function registerVideoTools(server: McpServer, client: PepitaApi): void {
  /* ── Video assets ──────────────────────────────────────────────────────────
   * Videos do NOT live in the site's file tree — they go through pepita's asset
   * pipeline (upload → transcode → HLS ladder + poster on the CDN). There is
   * deliberately no tool that takes a video's BYTES: a multi-GB file cannot
   * travel through a tool-call payload. The owner uploads in the editor's
   * VIDEOS destination, or on the page `create_upload_link` with `to: 'videos'`
   * opens for them (tools/storage.ts), where they see the per-minute charge first.
   * The library is generally available. The `enabled:false` / 403 handling
   * below is kept as a defensive fallback (a future gate could switch it off
   * for an account) — reported as a plain sentence, not an error.
   *
   * ⛔ ONLY A 403 WITHOUT A CODE IS THAT GATE: the availability gate answers a
   * bare 403. A role refusal carries `code: 'permission_denied'` and is an error
   * naming what the role doesn't allow: reporting it as "not available yet"
   * would tell the model a feature is missing when the person simply may not
   * use it.
   */
  const GATED = 'Video assets are not available yet.';

  /** A 403 from a raw call: the role refusal, or the old not-available gate. */
  async function forbidden(tool: string, res: Response): Promise<ToolResult> {
    let body: unknown = null;
    try {
      body = JSON.parse(await res.text());
    } catch {
      // not JSON — the bare gate
    }
    return refused(tool, body) ?? ok(GATED);
  }

  // The wire shape is `VideoAsset` (api/types.ts) — the exact rows
  // `GET /api/sites/[slug]/assets` returns.

  const enc = encodeURIComponent;

  server.registerTool(
    'list_videos',
    {
      title: 'List videos',
      description:
        "List the videos uploaded to a pepita site (they live in pepita's video pipeline, NOT in the " +
        'site files). Each ready asset carries the videoUrl (streaming) and thumbnailUrl (poster) you ' +
        'reference in the markup, plus its duration, size and pixel dimensions once pepita has ' +
        'measured them. To get a new video, call create_upload_link with to: "videos": the owner ' +
        'drops it on that page (or in the editor\'s VIDEOS destination). Videos are charged per ' +
        'minute from the workspace owner\'s balance, so tell them before they upload. ' +
        'Docs: https://pepita.dev/developers/#list_videos',
      inputSchema: { slug: z.string().describe('the site slug') },
      annotations: { title: 'List videos', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug }) => {
      try {
        const res = await client.json<{ enabled: boolean; assets: VideoAsset[] }>(
          `/api/sites/${enc(slug)}/assets`
        );
        if (!res.enabled) return ok(GATED);
        if (res.assets.length === 0) return ok('No video assets yet.');
        return ok(res.assets.map(formatVideoAsset).join('\n'));
      } catch (e) {
        return failed('list_videos', e);
      }
    }
  );

  server.registerTool(
    'get_video_original_url',
    {
      title: 'Get video original URL',
      description:
        'Get a time-limited download URL for the ORIGINAL uploaded file of a pepita video asset (the ' +
        'source, not the streaming ladder). Use the id from list_videos. The link expires in an ' +
        'hour and is a bearer secret — do not publish it in the site. ' +
        'Docs: https://pepita.dev/developers/#get_video_original_url',
      inputSchema: { slug: z.string(), id: z.string().describe('the asset id from list_videos') },
      annotations: { title: 'Get video original URL', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, id }) => {
      try {
        // The route 302s to a presigned GET; take the Location rather than
        // following it (we want the URL, not a gigabyte of body).
        const res = await client.raw(`/api/sites/${enc(slug)}/assets/${enc(id)}/original`, {
          redirect: 'manual'
        });
        if (res.status === 403) return forbidden('get_video_original_url', res);
        const location = res.headers.get('location');
        if (res.status !== 302 || !location)
          return fail(`get_video_original_url failed: ${res.status} ${await res.text()}`);
        return ok(`Original (expires in 1 h):\n${location}`);
      } catch (e) {
        return failed('get_video_original_url', e);
      }
    }
  );

  server.registerTool(
    'rename_video',
    {
      title: 'Rename video',
      description:
        "Rename an asset in a pepita site's asset library (currently the videos from " +
        'list_videos — more asset kinds are coming). Changes the display name ONLY: the id and ' +
        'every URL stay the same, so pages already referencing the asset keep working — a rename can ' +
        'never break the site. Docs: https://pepita.dev/developers/#rename_video',
      inputSchema: {
        slug: z.string(),
        id: z.string().describe('the asset id from list_videos'),
        new_name: z.string().describe('the new display name (a label, max 200 characters)')
      },
      annotations: {
        title: 'Rename video',
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true
      }
    },
    async ({ slug, id, new_name }) => {
      try {
        const res = await client.raw(`/api/sites/${enc(slug)}/assets/${enc(id)}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ filename: new_name })
        });
        if (res.status === 403) return forbidden('rename_video', res);
        if (!res.ok) return fail(`rename_video failed: ${res.status} ${await res.text()}`);
        return ok(
          `Asset ${id} renamed to "${new_name}". (Label only — its URLs and any pages referencing it keep working.)`
        );
      } catch (e) {
        return failed('rename_video', e);
      }
    }
  );

  server.registerTool(
    'delete_video',
    {
      title: 'Delete video',
      description:
        'Permanently delete a pepita video asset — the original, the streaming ladder and the poster. ' +
        'Assets are NOT versioned: restoring an old site version will not bring it back, and any page ' +
        'referencing it stops playing. Docs: https://pepita.dev/developers/#delete_video',
      inputSchema: { slug: z.string(), id: z.string().describe('the asset id from list_videos') },
      annotations: { title: 'Delete video', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async ({ slug, id }) => {
      try {
        const res = await client.raw(`/api/sites/${enc(slug)}/assets/${enc(id)}`, { method: 'DELETE' });
        if (res.status === 403) return forbidden('delete_video', res);
        if (!res.ok) return fail(`delete_video failed: ${res.status} ${await res.text()}`);
        return ok(`Video asset ${id} deleted — it no longer plays anywhere it was referenced.`);
      } catch (e) {
        return failed('delete_video', e);
      }
    }
  );
}
