import type { UndoAnswer } from '../platform/wire';

/** The user's undo history, reached through their open editor tab. Its own
 *  file: the client and its types are at their size budget. */
export interface UndoHistoryApi {
  /** List, undo or redo one step. A refusal (no tab, a file changed since) is
   *  an answer with `ok: false`, not a throw. */
  undoHistory(slug: string, op: 'list' | 'undo' | 'redo', args: { id?: string; limit?: number }): Promise<UndoAnswer>;
}

export function undoHistoryApi(
  raw: (path: string, init?: RequestInit) => Promise<Response>,
  httpError: (res: Response, verb: string) => Promise<Error>
): UndoHistoryApi {
  return {
    async undoHistory(slug, op, args) {
      const res = await raw(`/api/v1/sites/${encodeURIComponent(slug)}/history/${op}`, {
        method: 'POST',
        body: JSON.stringify(args)
      });
      const body = (await res.clone().json().catch(() => null)) as UndoAnswer | null;
      if (res.ok || (body && typeof body.message === 'string')) return body ?? { ok: false, message: 'No answer.' };
      throw await httpError(res, `undo history ${op}`);
    }
  };
}
