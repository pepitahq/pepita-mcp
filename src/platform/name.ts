/**
 * THE NAME RULE — one rule for the NAME of a site, a form and a collection.
 * A name is only what people read: nothing is keyed by it and nothing parses
 * it, so the rule is as loose as a label can be. Unicode is welcome (an Arabic
 * or CJK site name is a NAME,
 * and only its TAG has to be ASCII), names need not be unique (the tag tells two
 * "Contact" forms apart), and the only refusals are the ones that would break a
 * label: empty, too long to show, or carrying a line break or other control
 * character into a subject line or a header.
 */

/** Max characters (code points, not UTF-16 units) in a name. */
export const NAME_MAX = 80;

/** The one sentence every surface shows for an unusable name. */
export const NAME_RULE =
  `A name needs 1 to ${NAME_MAX} characters, without line breaks.`;

// C0 controls (line breaks, tabs, NUL…), DEL and the C1 range.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** The trimmed name, or `null` when it breaks THE NAME RULE. */
export function validateName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.trim();
  const length = [...name].length;
  if (length < 1 || length > NAME_MAX) return null;
  if (CONTROL.test(name)) return null;
  return name;
}
