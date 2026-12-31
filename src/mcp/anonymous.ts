/**
 * Who can call each tool, and the tools for someone who hasn't signed in.
 *
 * Every tool declares `securitySchemes`: the ones listed in ANONYMOUS_TOOLS
 * work with no account (`noauth`) or signed in (`oauth2`), every other one
 * needs a signed-in account. The list is the same for everyone, so a client
 * that signs in mid-conversation keeps the tools it already has.
 *
 * With no account, a person gets one site, held by the key `create_site`
 * answers with: the model passes it back as `site_key` on every call about the
 * site (api/anonymous.ts). Every such answer ends with the same line: the site
 * is a temporary draft, the claim link, and the day it is deleted unless
 * claimed. A tool that needs an account answers with a marker the worker turns
 * into a sign-in request the client understands (worker/auth-required.ts).
 */
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SIGN_IN_REQUIRED, claimLink, type AnonymousSeen, type PepitaApi } from '../platform';
import { failed, ok, type ToolResult } from './tools/result.js';

/** The tools that work before sign-in. */
export const ANONYMOUS_TOOLS: ReadonlySet<string> = new Set([
  'create_site',
  'get_site_status',
  'list_site_files',
  'read_site_file',
  'write_site_file',
  'edit_site_file',
  'delete_site_file',
  'read_served_page',
  'create_preview',
  'update_preview',
  'list_previews',
  'undo_step',
  'redo_step',
  'list_undo_history',
  'get_building_guide',
  'create_collection',
  'set_name',
  'list_content_templates',
  'read_content_template',
  'write_content_template',
  'save_content_template',
  'delete_content_template',
  'read_content_file',
  'write_content_file',
  'list_content_records',
  'add_content_records',
  'update_content_record',
  'delete_content_record',
  'publish_content_record',
  'unpublish_content_record'
]);

/** Anonymous tools that are about no site, so take no key. */
const KEYLESS: ReadonlySet<string> = new Set(['create_site', 'get_building_guide']);

export const OAUTH_SCOPES = ['sites:read', 'sites:write'];

export type SecurityScheme = { type: 'noauth' } | { type: 'oauth2'; scopes: string[] };

export function securitySchemes(tool: string): SecurityScheme[] {
  const oauth: SecurityScheme = { type: 'oauth2', scopes: OAUTH_SCOPES };
  return ANONYMOUS_TOOLS.has(tool) ? [{ type: 'noauth' }, oauth] : [oauth];
}

export const SITE_KEY_ARG = z
  .string()
  .optional()
  .describe(
    'only for a site built before the person signed in: the site_key create_site answered with. ' +
      'Leave it out once they are signed in.'
  );

/** The `_meta` key a tool's answer carries when it needs a signed-in account. */
export const AUTH_REQUIRED_META = 'pepita/auth_required';

/** Beside it, when a `site_key` would have done as well as an account. */
export const MISSING_SITE_KEY_META = 'pepita/missing_site_key';

export function authRequired(tool: string, missingSiteKey = false): ToolResult {
  return {
    content: [{ type: 'text', text: `${tool} needs a signed-in pepita account.` }],
    isError: true,
    _meta: { [AUTH_REQUIRED_META]: tool, ...(missingSiteKey ? { [MISSING_SITE_KEY_META]: true } : {}) }
  };
}

/** The tool an answer asks sign-in for, or null. */
export function authRequiredTool(result: unknown): string | null {
  const meta = (result as { _meta?: Record<string, unknown> } | null)?._meta;
  const tool = meta?.[AUTH_REQUIRED_META];
  return typeof tool === 'string' ? tool : null;
}

/** Whether an answer that asks for sign-in could have had a `site_key` instead. */
export function missingSiteKey(result: unknown): boolean {
  return (result as { _meta?: Record<string, unknown> } | null)?._meta?.[MISSING_SITE_KEY_META] === true;
}

/** What the anonymous handlers need from the worker. */
export interface AnonymousCaller {
  /** The app's origin, for the claim link. */
  appOrigin: string;
  /** A client for one site's key, or for no site (create, the guide), and
   *  what it saw in the app's answers. */
  clientFor(key?: string): { client: PepitaApi; seen: AnonymousSeen };
}

type Handler = (args: Record<string, unknown>, extra: unknown) => ToolResult | Promise<ToolResult>;
type RegisterAll = (server: McpServer, client: PepitaApi) => void;

/** The day a site is deleted, or how long it has, when the answer didn't say. */
function deletedOn(expiresAt: number | undefined): string {
  if (!expiresAt) return 'three days after it was made';
  return `on ${new Date(expiresAt * 1000).toISOString().slice(0, 10)}`;
}

/** The line every anonymous answer about a site ends with. */
export function claimFooter(appOrigin: string, key: string, expiresAt: number | undefined): string {
  return (
    '\n\nThis site is a temporary draft until the person claims it. It is not on its pepita.page ' +
    `address, nothing on it is public except preview links, and it is deleted ${deletedOn(expiresAt)} ` +
    `unless claimed. To keep it and put it live, they sign in through this link: ${claimLink(appOrigin, key)} ` +
    'Give them that link in your reply. Until it is claimed, share the site only through a preview ' +
    'link (create_preview), not an editor or pepita.page link.'
  );
}

function withText(result: ToolResult, extra: string): ToolResult {
  const [first, ...rest] = result.content;
  if (!first) return { ...result, content: [{ type: 'text', text: extra.trim() }] };
  return { ...result, content: [{ ...first, text: first.text + extra }, ...rest] };
}

/** Each tool's handler, built against one client: how an anonymous call runs
 *  the same code as a signed-in one, with its own site's key. */
function handlersFor(registerAll: RegisterAll, client: PepitaApi): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  const recorder = {
    registerTool(name: string, _config: unknown, handler: Handler) {
      handlers.set(name, handler);
    }
  };
  registerAll(recorder as unknown as McpServer, client);
  return handlers;
}

async function createAnonymously(name: unknown, caller: AnonymousCaller): Promise<ToolResult> {
  const { client, seen } = caller.clientFor();
  try {
    const r = await client.createAnonymousSite(typeof name === 'string' ? name : '');
    return ok(
      `Created "${r.name}" — slug ${r.slug}, site_key ${r.siteKey}\n` +
        'Pass this site_key on every call about this site, with the slug. Treat it like a password: ' +
        'it goes only into tool calls and the claim link below, so never write it out in a reply.\n' +
        'Nothing is public yet. Build its pages with write_site_file, then create_preview for a link ' +
        'to show the person.' +
        claimFooter(caller.appOrigin, r.siteKey, r.expiresAt)
    );
  } catch (e) {
    if (seen.code === 'anonymous_disabled') return authRequired('create_site');
    return withText(
      failed('create_site', e),
      '\nIf the person signs in to pepita, you can create the site on their account instead.'
    );
  }
}

/** The handler a tool runs with when the caller has no account. */
function anonymousHandler(name: string, caller: AnonymousCaller, registerAll: RegisterAll): Handler {
  if (!ANONYMOUS_TOOLS.has(name)) return () => authRequired(name);
  if (name === 'create_site') return (args) => createAnonymously(args.name, caller);
  return async (args, extra) => {
    const key = typeof args.site_key === 'string' ? args.site_key.trim() : '';
    // Most often someone with an account whose sign-in ran out, so ask for
    // sign-in; the line also says what to do about a site built without one.
    if (!KEYLESS.has(name) && !key) return authRequired(name, true);
    const { client, seen } = caller.clientFor(key || undefined);
    const result = await handlersFor(registerAll, client).get(name)!(args, extra);
    if (seen.code === 'anonymous_disabled' || seen.code === SIGN_IN_REQUIRED) return authRequired(name);
    // The app's own words say what happened and what to do; no claim link for
    // a site that has gone or now belongs to an account.
    if (!key || seen.code === 'claimed' || seen.code === 'expired') return result;
    return withText(result, claimFooter(caller.appOrigin, key, seen.expiresAt));
  };
}

/** A signed-in call that names a key: the model may not know the site was claimed. */
function signedInHandler(handler: Handler): Handler {
  return async (args, extra) => {
    const result = await handler(args, extra);
    if (!result.isError || typeof args.site_key !== 'string' || !args.site_key) return result;
    return withText(
      result,
      '\nIf this site was built before the person signed in, call claim_site with its site_key ' +
        'first, then use the slug claim_site answers with, without site_key.'
    );
  };
}

/**
 * The server the tools are registered on: each tool declares who can call it,
 * and the anonymous ones that are about a site take `site_key`. With a caller,
 * every handler is the anonymous one.
 */
export function withAccess(server: McpServer, registerAll: RegisterAll, caller?: AnonymousCaller): McpServer {
  const register = server.registerTool.bind(server) as unknown as (n: string, c: unknown, h: Handler) => unknown;
  const access = {
    registerTool(name: string, config: { inputSchema?: Record<string, unknown>; _meta?: Record<string, unknown> }, handler: Handler) {
      const keyed = ANONYMOUS_TOOLS.has(name) && !KEYLESS.has(name);
      const declared = {
        ...config,
        ...(keyed ? { inputSchema: { ...config.inputSchema, site_key: SITE_KEY_ARG } } : {}),
        _meta: { ...config._meta, securitySchemes: securitySchemes(name) }
      };
      return register(name, declared, caller ? anonymousHandler(name, caller, registerAll) : signedInHandler(handler));
    }
  };
  return access as unknown as McpServer;
}
