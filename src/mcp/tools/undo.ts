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
        "List a site's undo steps, newest first: the user's edits, the editor AI's changes, and changes " +
        'made here while the editor was open. Works only while the user has the site open in the ' +
        'editor.',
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
        'Undo one step, by default the newest. Later steps that changed the same files are undone too. ' +
        'If a file has changed since, nothing is undone. Works only while the user has the site open in ' +
        'the editor.',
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
        'Redo an undone step, by default the one undone last. Not possible after a newer change. Works ' +
        'only while the user has the site open in the editor.',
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
