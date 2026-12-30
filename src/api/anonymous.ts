/**
 * Sites built before sign-in: the client's half.
 *
 * Someone with no pepita account can have one site built through the
 * connector. The site is held by a key that `create_site` hands the model,
 * which passes it back on every call as `site_key`. The app keeps only its
 * hash. Until a signed-in person claims it, the site sits in pepita's holding
 * workspace: it isn't on its pepita.page address, its preview carries a
 * "temporary draft" bar, its forms take nothing, and it is deleted after seven
 * days.
 *
 * Its calls go to the app's `/api/v1/anonymous/…` routes, which take only this
 * connector's requests: the shared internal secret, the client's IP (the app
 * keeps a daily-changing hash of it, for the per-address limit), and the key in
 * a header, never in the URL, so it reaches no log line.
 */
import { PepitaHttpError } from './client';

export const ANONYMOUS_KEY_HEADER = 'X-Pepita-Anonymous-Key';
export const CLIENT_IP_HEADER = 'X-Pepita-Client-IP';
export const INTERNAL_SECRET_HEADER = 'X-Internal-Secret';
/** On every keyed answer: when the site is deleted unless claimed (Unix seconds). */
export const EXPIRES_HEADER = 'X-Pepita-Anonymous-Expires';

/** The code a call answers with when it needs a signed-in account. */
export const SIGN_IN_REQUIRED = 'sign_in_required';

export interface AnonymousSeen {
  expiresAt?: number;
  code?: string;
}

/** How an anonymous client reaches the app. */
export interface AnonymousAuth {
  /** The connector's internal secret: sent only over the service binding. */
  secret: string;
  /** The caller's IP, as Cloudflare saw it. */
  ip: string;
  /** The site key, for every call about one site. Absent for create and the guide. */
  key?: string;
  /** Filled in by the client from each answer: when the site expires, and the
   *  code of the last refusal. */
  seen?: AnonymousSeen;
}

/**
 * The site routes an anonymous caller may reach, as the app lists them, under
 * `/api/v1/sites/<slug>`. The app refuses anything else on its own; this list
 * is here so the model reads "sign in first" for those calls instead of a 404.
 */
const SITE_ROUTES: ReadonlyArray<[method: string, route: string]> = [
  ['PATCH', '/'],
  ['GET', '/overview'],
  ['GET', '/tree'],
  ['GET', '/served'],
  ['POST', '/draft/write'],
  ['POST', '/draft/delete'],
  ['GET', '/previews'],
  ['POST', '/previews'],
  ['POST', '/previews/[name]'],
  ['POST', '/history/[op]'],
  ['POST', '/collections'],
  ['GET', '/templates/content'],
  ['POST', '/templates/content'],
  ['PUT', '/templates/content/[id]'],
  ['DELETE', '/templates/content/[id]'],
  ['POST', '/templates/content/[id]/open'],
  ['POST', '/templates/content/[id]/save'],
  ['GET', '/templates/content/[id]/assets/[kind]'],
  ['PUT', '/templates/content/[id]/assets/[kind]'],
  ['POST', '/templates/content/[id]/variants'],
  ['PUT', '/templates/content/[id]/variants/[variant]'],
  ['DELETE', '/templates/content/[id]/variants/[variant]'],
  ['POST', '/templates/content/[id]/variants/[variant]/open'],
  ['POST', '/templates/content/[id]/variants/[variant]/save'],
  ['GET', '/data/content'],
  ['GET', '/data/content/[name]'],
  ['POST', '/data/content/[name]'],
  ['POST', '/data/content/[name]/batch'],
  ['PUT', '/data/content/[name]/[id]'],
  ['DELETE', '/data/content/[name]/[id]'],
  ['POST', '/data/content/[name]/[id]/live']
];

const SITE_MATCHERS = SITE_ROUTES.map(([method, route]) => ({
  method,
  re: new RegExp(`^${route === '/' ? '' : route.replace(/\[\w+\]/g, '[^/]+')}$`)
}));

const SITE_PREFIX = /^\/api\/v1\/sites\/([^/?]+)(\/[^?]*)?(\?.*)?$/;
const GUIDE_PREFIX = /^\/api\/v1\/mcp\/guide\/([^/?]+)$/;

/** The create route: no key yet. */
export const ANONYMOUS_CREATE_PATH = '/api/v1/anonymous/sites';

/**
 * Where an anonymous call goes instead of the signed-in route, or null when
 * the call needs a signed-in account.
 */
export function anonymousPath(method: string, path: string): string | null {
  if (path === ANONYMOUS_CREATE_PATH) return method === 'POST' ? path : null;
  const guide = GUIDE_PREFIX.exec(path);
  if (guide) return method === 'GET' ? `/api/v1/anonymous/guide/${guide[1]}` : null;
  const site = SITE_PREFIX.exec(path);
  if (!site || site[1] === 'claim') return null;
  const sub = site[2] ?? '';
  const m = method.toUpperCase();
  if (!SITE_MATCHERS.some((r) => r.method === m && r.re.test(sub))) return null;
  return `/api/v1/anonymous/sites/${site[1]}${sub}${site[3] ?? ''}`;
}

/** The refusal for a call an anonymous caller can't make. */
export function signInRequired(): PepitaHttpError {
  return new PepitaHttpError(401, 'This needs a signed-in pepita account.', SIGN_IN_REQUIRED);
}

/** The claim page for a key, on the app's origin. */
export function claimLink(appOrigin: string, key: string): string {
  return `${appOrigin.replace(/\/+$/, '')}/claim/${key}`;
}

/** What anonymous create answers. */
export interface AnonymousSite {
  slug: string;
  name: string;
  siteKey: string;
  claimUrl: string;
  /** Unix seconds. */
  expiresAt: number;
  previewHint?: string;
}

/** What a claim answers. */
export interface ClaimedSite {
  slug: string;
  name: string;
  workspace?: { id: string; name: string };
  alreadyClaimed?: boolean;
  /** App-relative: `/sites/<slug>/editor`. */
  editorUrl: string;
}

export interface AnonymousApi {
  /** Create the one site a caller may have before signing in. Anonymous clients only. */
  createAnonymousSite(name: string): Promise<AnonymousSite>;
  /** Move a site built before sign-in into the signed-in caller's workspace. */
  claimSite(siteKey: string, workspaceId?: string): Promise<ClaimedSite>;
}

export function anonymousApi(json: <T>(path: string, init?: RequestInit) => Promise<T>): AnonymousApi {
  return {
    createAnonymousSite(name) {
      return json<AnonymousSite>(ANONYMOUS_CREATE_PATH, { method: 'POST', body: JSON.stringify({ name }) });
    },
    claimSite(siteKey, workspaceId) {
      return json<ClaimedSite>('/api/v1/sites/claim', {
        method: 'POST',
        body: JSON.stringify({ siteKey, workspaceId })
      });
    }
  };
}
