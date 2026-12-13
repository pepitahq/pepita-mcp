/** Response shapes the API client returns that the tools only pass through. */

export interface TemplateMeta {
  id: string;
  name: string;
  sha: string;
  sizeBytes: number;
  createdAt: number;
  subject: string;
  from: string;
  fromName: string;
  toField: string;
  /** Empty means no Reply-To header. */
  replyTo: string;
}

export interface TemplateImageMeta {
  name: string;
  size: number;
}

export interface ContentTemplateMeta {
  id: string;
  name: string;
  sha: string;
  sizeBytes: number;
  /** Older stylesheet name, read only as a fallback for `styleSha`. */
  cssKey: string | null;
  styleSha: string | null;
  scriptSha: string | null;
  /** Layout name → its body's sha. */
  variants: Record<string, string | null>;
}

export type CollectionKind = 'form' | 'content';

export type UploadTarget = 'storage' | 'videos';

export interface StepSummary {
  id: string;
  what: string;
  /** "you", "AI", "connected AI" or a person's name. */
  by: string;
  at: string;
  state: 'done' | 'undone';
  files: string[];
  /** Why it can't be undone, when it can't. */
  blocked?: string;
}

/** What undo, redo and the history list answer. */
export interface UndoAnswer {
  ok: boolean;
  message: string;
  steps?: StepSummary[];
}
