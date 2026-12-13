/**
 * Size and length limits the tools state up front, so a model can avoid a
 * refusal instead of meeting one. The pepita server enforces its own copy of
 * each and is authoritative: if these lag behind, the server still refuses.
 */

/** Largest single file Storage accepts. */
export const STORAGE_MAX_FILE_BYTES = 95 * 1024 * 1024;

/** Largest single file in a site's source. */
export const WORKTREE_PER_FILE_BYTES = 20 * 1024 * 1024;

/** An upload-request link: how many files it can ask for, and how long its
 *  message and each file's label may be. */
export const MAX_REQUEST_SLOTS = 10;
export const ASK_MAX_CHARS = 200;
export const SLOT_LABEL_MAX_CHARS = 60;
