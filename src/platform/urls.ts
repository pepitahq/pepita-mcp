/** Addresses the tools hand to people. */

/** The domain sites are shown on. */
export const SITE_DOMAIN = 'pepita.page';

/** Published site URL, e.g. https://acme.pepita.page */
export const siteLiveUrl = (slug: string): string => `https://${slug}.${SITE_DOMAIN}`;

/** Published host (no scheme), e.g. acme.pepita.page */
export const siteLiveHost = (slug: string): string => `${slug}.${SITE_DOMAIN}`;

/** The editor page for a site, optionally opened on one served address
 *  (`/blog/hello`), so a model can show what it built. */
export const siteEditorUrl = (slug: string, page?: string): string =>
  `https://app.pepita.dev/sites/${encodeURIComponent(slug)}/editor` +
  (page ? `?page=${encodeURIComponent(page)}` : '');

/** The public URL of an image beside a confirmation-email template. */
export function templateImageUrl(host: string, assetId: string, name: string): string {
  return `https://${host}/__pepita/tpl/${assetId}/${name}`;
}
