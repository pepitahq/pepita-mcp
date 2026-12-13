/**
 * `_redirects` — per-site redirect rules, from a root `_redirects` file in the
 * format static hosts share: one rule per line, `source destination [status]`.
 * pepita compiles the file on publish and applies the rules ONLY where it would
 * otherwise answer 404, so a wrong rule can never hide a page that exists. Here,
 * the write tools use the same parser to report ignored lines back to the
 * writer (`redirectsWriteNote`) — at publish time there is nobody to tell.
 *
 * NO REGULAR EXPRESSION is built from a rule. With at most one `*`, and only at
 * the end, a rule is an exact match or a prefix match, and the splat is the
 * remainder — so there is nothing to backtrack and no ReDoS, the same property
 * `_headers`' matcher holds.
 */

export type RedirectStatus = 301 | 302 | 303 | 307 | 308;

export interface RedirectRule {
  /** The literal part of the source, percent-ENCODED the way a browser sends a
   *  path: the whole source, or everything before its trailing `*`. */
  source: string;
  /** True when the source ended in `*` — a PREFIX match whose remainder is the splat. */
  splat: boolean;
  /** Percent-encoded, so it is always safe to put in a `Location` header. May
   *  contain one `:splat`, never in the scheme or host. */
  destination: string;
  status: RedirectStatus;
}

export interface CompiledRedirects {
  rules: RedirectRule[];
  /** One plain-language line per ignored input line, numbered. */
  warnings: string[];
}

export const REDIRECTS_FILE = '_redirects';
/** The compiled rules are read on every request to the site, exactly as
 *  `_headers` rules are — this cap is what keeps that cheap. */
export const MAX_REDIRECT_RULES = 100;
export const MAX_REDIRECT_LINE_CHARS = 1000;

const STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
/** 302, not 301: browsers remember a 301, so a later change of destination would
 *  never reach anyone who already followed the old one. */
const DEFAULT_STATUS: RedirectStatus = 302;
const SPLAT = ':splat';
const WELL_KNOWN = '/.well-known';
/** A `:name` placeholder at the start of a path segment or a query value. */
const PLACEHOLDER_RE = /(^|[/?&=]):[A-Za-z_]/;
/** Only used to make the URL parser percent-encode a path; never fetched. */
const ENCODE_BASE = 'https://redirect.invalid';
const PROTOCOL_RELATIVE =
  'a protocol-relative destination ("//…") is read by browsers as another site — write the full https:// address instead';

/** Apple and Google accept only a direct 200 for the app-link files under
 *  `/.well-known/`; after a redirect the association fails silently. */
function isWellKnown(pathname: string): boolean {
  return pathname === WELL_KNOWN || pathname.startsWith(`${WELL_KNOWN}/`);
}

/** The path as a browser puts it on the wire, so `/rólunk` in the file matches a
 *  request for `/r%C3%B3lunk`. `*` and `:` are not in the path-encode set, so a
 *  trailing `*` and a `:splat` both survive. */
function encodePath(p: string): string {
  return new URL(p, ENCODE_BASE).pathname;
}

function checkSource(from: string): string | null {
  if (!from.startsWith('/')) return 'the source must start with "/"';
  const stars = from.split('*').length - 1;
  if (stars > 1 || (stars === 1 && !from.endsWith('*'))) {
    return 'a "*" may only be the last character of the source';
  }
  if (from.includes('?') || from.includes('#')) {
    return 'the source matches the path only — leave out the query string and "#"';
  }
  if (PLACEHOLDER_RE.test(from)) {
    return '":name" placeholders are not supported — end the source with "*" and use ":splat"';
  }
  return null;
}

function checkDestination(to: string, splat: boolean): { value: string } | { problem: string } {
  if (to.startsWith('//') || to.startsWith('/\\')) return { problem: PROTOCOL_RELATIVE };
  const splats = to.split(SPLAT).length - 1;
  if (splats > 1) return { problem: '":splat" may appear only once in the destination' };
  if (splats === 1 && !splat) return { problem: '":splat" needs a "*" at the end of the source' };
  const bare = to.split(SPLAT).join('').replace(/^https?:\/\//i, '');
  if (PLACEHOLDER_RE.test(bare)) {
    return { problem: '":name" placeholders are not supported — only ":splat"' };
  }

  if (/^https?:\/\//i.test(to)) {
    // The visitor must never choose WHERE an absolute redirect goes, so the
    // authority (userinfo, host, port) has to be literal.
    const authority = to.slice(to.indexOf('://') + 3).split(/[/?#]/, 1)[0];
    if (authority.includes(SPLAT)) {
      return { problem: '":splat" may only appear after the host of the destination' };
    }
    try {
      // `href` is fully ASCII: punycode host, percent-encoded path.
      return { value: new URL(to).href };
    } catch {
      return { problem: 'the destination is not a valid web address' };
    }
  }

  if (!to.startsWith('/')) {
    return {
      problem: 'the destination must be a path starting with "/" or an http:// or https:// address'
    };
  }
  const u = new URL(to, ENCODE_BASE);
  const value = u.pathname + u.search + u.hash;
  // The URL parser turns "\" into "/", so re-check the shape it produced.
  if (value.startsWith('//')) return { problem: PROTOCOL_RELATIVE };
  return { value };
}

/** One line → a rule, or the reason it is ignored. */
function parseLine(line: string): RedirectRule | string {
  const parts = line.split(/\s+/);
  if (parts.length < 2 || parts.length > 3) return 'expected "source destination [status]"';
  const [from, to, code] = parts;

  const status = code === undefined ? DEFAULT_STATUS : Number(code);
  if ((code !== undefined && !/^\d{3}$/.test(code)) || !STATUSES.has(status)) {
    return `"${code}" is not a redirect status — use 301, 302, 303, 307 or 308`;
  }

  const sourceProblem = checkSource(from);
  if (sourceProblem) return sourceProblem;
  const splat = from.endsWith('*');
  const source = encodePath(splat ? from.slice(0, -1) : from);
  if (isWellKnown(source)) {
    return 'nothing under /.well-known/ is ever redirected (app links need a direct answer there)';
  }

  const dest = checkDestination(to, splat);
  if ('problem' in dest) return dest.problem;

  // Only the CERTAIN loops: the destination is the source itself. Anything
  // subtler is stopped by the shadowing order (a destination that is a real
  // file is served, not redirected again) or by the browser's own chain cap.
  if (dest.value.startsWith('/')) {
    const destPath = dest.value.split(/[?#]/, 1)[0];
    if (destPath === (splat ? source + SPLAT : source)) {
      return 'the destination is the source itself, which would redirect forever';
    }
  }

  return { source, splat, destination: dest.value, status: status as RedirectStatus };
}

/**
 * Parse a `_redirects` file into ordered rules plus warnings. Never throws — a
 * malformed line is dropped with a numbered warning and every other line still
 * counts.
 */
export function parseRedirectsFile(text: string): CompiledRedirects {
  const rules: RedirectRule[] = [];
  const warnings: string[] = [];
  let truncated = false;

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const at = `Line ${i + 1}`;
    if (line.length > MAX_REDIRECT_LINE_CHARS) {
      warnings.push(`${at}: longer than ${MAX_REDIRECT_LINE_CHARS} characters — ignored.`);
      continue;
    }
    if (rules.length >= MAX_REDIRECT_RULES) {
      if (!truncated) {
        warnings.push(
          `${at} onwards: only the first ${MAX_REDIRECT_RULES} rules are used — the rest were ignored.`
        );
        truncated = true;
      }
      continue;
    }
    const parsed = parseLine(line);
    if (typeof parsed === 'string') warnings.push(`${at}: ${parsed} — ignored.`);
    else rules.push(parsed);
  }
  return { rules, warnings };
}

/** Append the request's query to `target`, before any `#fragment` it carries —
 *  naive appending would put the query inside the fragment. */
function appendQuery(target: string, search: string): string {
  if (search.length <= 1) return target;
  const hashAt = target.indexOf('#');
  const base = hashAt === -1 ? target : target.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : target.slice(hashAt);
  const sep = !base.includes('?') ? '?' : base.endsWith('?') || base.endsWith('&') ? '' : '&';
  return base + sep + search.slice(1) + hash;
}

/**
 * The redirect for a request, or null. `pathname` is the RAW, still-encoded
 * `url.pathname` — never decoded, so `%2F` and dots in the splat travel through
 * unchanged. `search` is `url.search` (`''` or `?…`).
 *
 * The caller decides WHEN to ask: the router calls this only after every
 * "something real exists here" step has missed.
 */
export function matchRedirect(
  rules: readonly RedirectRule[],
  pathname: string,
  search: string
): { status: RedirectStatus; location: string } | null {
  if (isWellKnown(pathname)) return null;
  for (const rule of rules) {
    let rest: string;
    if (rule.splat) {
      if (!pathname.startsWith(rule.source)) continue;
      rest = pathname.slice(rule.source.length);
    } else {
      if (pathname !== rule.source) continue;
      rest = '';
    }
    // split/join, never String.replace: `$&` and `$1` in a request path are
    // substitution syntax to `replace` and would rewrite the target.
    const target = rule.destination.split(SPLAT).join(rest);
    // `/r/* /:splat` + a request for `/r//evil.example` would otherwise answer
    // `Location: //evil.example` — an open redirect to another site, from this site's own domain.
    if (target.startsWith('//') || target.startsWith('/\\')) return null;
    return { status: rule.status, location: appendQuery(target, search) };
  }
  return null;
}

/**
 * The text a write tool appends after writing the root `_redirects`, so the
 * writer learns which lines will not take effect while it can still fix them.
 * `''` for every other path. The rule count is reported even when nothing was
 * dropped, because the other half of the news — it applies after Publish — is
 * something the writer has to pass on.
 */
export function redirectsWriteNote(path: string, content: string): string {
  if (path !== REDIRECTS_FILE) return '';
  const { rules, warnings } = parseRedirectsFile(content);
  const count = `${rules.length} redirect rule${rules.length === 1 ? '' : 's'}`;
  const head = `${count} will apply once the site is published (a preview link applies them too).`;
  if (warnings.length === 0) return head;
  return `${head} These lines will be ignored — fix them and write the file again:\n- ${warnings.join('\n- ')}`;
}
