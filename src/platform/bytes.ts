/**
 * A byte count for people: "312 MB", "1 GB", "4.2 MB", "850 KB".
 *
 * Binary units (1 MB = 1024 × 1024 bytes) with the familiar short labels,
 * because every limit in pepita is defined that way (`WORKTREE_PER_FILE_BYTES`,
 * `STORAGE_MAX_FILE_BYTES`), and "100 MB" must read as exactly the cap. One
 * decimal below 10 of a unit, none above, and never a trailing ".0".
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  if (unit === 0) return `${Math.round(value)} B`;
  const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${rounded} ${units[unit]}`;
}
