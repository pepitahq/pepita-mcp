import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PepitaApi, UndoAnswer } from '../../platform';
import { ok, fail, failed, refused, type ToolResult } from './result.js';

/**
 * The user's undo history. It is kept in the
 * user's open editor, so every call is answered by their editor tab: with no
 * tab open, the answer says so. Changes made through this connector are in it
 * as "connected AI" steps, but only those made while the editor was open.
 */

function answer(tool: string, res: UndoAnswer): ToolResult {
  // The history routes answer a refusal as a body with a message, which the
  // client returns rather than throws; a role refusal carries its code there.
  const denied = refused(tool, res);
  if (denied) return denied;
  const text = res.steps ? `${res.message}\n\n${JSON.stringify(res.steps, null, 2)}` : res.message;
  return res.ok ? ok(text) : fail(`${tool}: ${text}`);
}

export function registerUndoTools(server: McpServer, client: PepitaApi): void {
  server.registerTool(
    'list_undo_history',
    {
      title: 'List undo history',
      description:
        "List the steps in the user's undo history for a site, newest first: their own edits, deletes " +
        'and pastes, the editor AI\'s replies, and changes made through this connector while the editor ' +
        'was open. Each step has an id, what it did, who made it, its files, and whether it is done or ' +
        'undone. Works only while the user has the site open in the editor.',
      inputSchema: { slug: z.string(), limit: z.number().int().min(1).max(200).optional() },
      annotations: { title: 'List undo history', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, limit }) => {
      try {
        return answer('list_undo_history', await client.undoHistory(slug, 'list', { limit }));
      } catch (e) {
        return failed('list_undo_history', e);
      }
    }
  );

  server.registerTool(
    'undo_step',
    {
      title: 'Undo a step',
      description:
        "Undo one step of the user's undo history, putting its files back as they were. Without an id, " +
        'the newest step. Later steps that changed the same files are undone with it. If a file was ' +
        'changed again since, nothing is undone and the answer names the file. Works only while the user ' +
        'has the site open in the editor. Like any change, it is live only after publish_site.',
      inputSchema: { slug: z.string(), id: z.string().optional().describe('a step id from list_undo_history') },
      annotations: { title: 'Undo a step', readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, id }) => {
      try {
        return answer('undo_step', await client.undoHistory(slug, 'undo', { id }));
      } catch (e) {
        return failed('undo_step', e);
      }
    }
  );

  server.registerTool(
    'redo_step',
    {
      title: 'Redo a step',
      description:
        'Redo a step that was undone. Without an id, the step undone most recently. A step can no longer ' +
        'be redone once a new change was made after it was undone. Works only while the user has the site ' +
        'open in the editor.',
      inputSchema: { slug: z.string(), id: z.string().optional().describe('a step id from list_undo_history') },
      annotations: { title: 'Redo a step', readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, id }) => {
      try {
        return answer('redo_step', await client.undoHistory(slug, 'redo', { id }));
      } catch (e) {
        return failed('redo_step', e);
      }
    }
  );
}
