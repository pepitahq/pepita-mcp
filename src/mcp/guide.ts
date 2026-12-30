/**
 * The building guide's topics. The text itself is served by pepita
 * (`GET /api/v1/mcp/guide/:topic`), where it shares its contracts with pepita's
 * in-editor AI, so a wording change ships without a connector release. A new
 * topic needs one: the list is the tool's input schema.
 */
export const GUIDE_TOPICS = [
  'overview',
  'forms',
  'confirmation-emails',
  'video',
  'headers-and-csp',
  'redirects',
  'dynamic-content',
  'onboarding'
] as const;

export type GuideTopic = (typeof GUIDE_TOPICS)[number];
