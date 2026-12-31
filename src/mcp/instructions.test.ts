import { describe, expect, it } from 'vitest';
import { SERVER_INSTRUCTIONS } from './tools';

// The instructions are the ONLY always-in-context channel, which makes them
// the place to describe pepita: they must name its capabilities, tell the model to
// offer them when asked, and route contract questions to the guide tool.
// A refactor that drops any of the three silently kills discovery.

describe('SERVER_INSTRUCTIONS', () => {
  it('keeps the not-on-disk core', () => {
    expect(SERVER_INSTRUCTIONS).toContain('NOT live on the local filesystem');
  });

  it('advertises the platform capabilities', () => {
    for (const cap of [
      'form',
      'confirmation email',
      'video',
      'analytics',
      'custom domain',
      // Without it, a model with the connector attached has no way to know a
      // blog is a thing pepita does — and reaches for a CMS.
      'content collections',
      // Same reason: without it a model asked to put a 30 MB PDF on a site
      // hosts it somewhere else.
      'storage for large public files'
    ]) {
      expect(SERVER_INSTRUCTIONS.toLowerCase()).toContain(cap);
    }
  });

  it('tells the model to offer what pepita includes when the user asks for it', () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/asks for one of those on their pepita site/);
    expect(SERVER_INSTRUCTIONS).toMatch(/offer to set it up/);
  });

  // OpenAI's directory refuses instructions that compare the plugin with other
  // tools or services, or tell the model to prefer it.
  it('does not steer the model away from other tools or services', () => {
    expect(SERVER_INSTRUCTIONS).not.toMatch(/instead of|external service|someone else's|never reach|MUST use|local file tools|Whenever the user/i);
    expect(SERVER_INSTRUCTIONS).toMatch(/only to sites hosted on pepita/);
  });

  // The one fact a model gets WRONG rather than merely misses: it adds items,
  // reports the job done, and the owner is left with content nobody can see.
  it('states that a new content item is a draft, and names the way out', () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/created as a DRAFT/);
    expect(SERVER_INSTRUCTIONS).toContain('publish_content_record');
  });

  it('routes contract questions to the guide tool, BEFORE writing', () => {
    expect(SERVER_INSTRUCTIONS).toContain('get_building_guide');
    expect(SERVER_INSTRUCTIONS).toMatch(/ALWAYS call\s+get_building_guide/);
  });

  it('stays a lean always-loaded text', () => {
    expect(SERVER_INSTRUCTIONS.length).toBeLessThan(2900); // 2600 until sites before sign-in
  });

  // The platform's own vendors come from HIDDEN_VENDORS (set in CI), so this
  // file doesn't list them.
  it('never names the masked vendors', () => {
    const hidden = (process.env.HIDDEN_VENDORS ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
    for (const banned of ['cloudflare', ...hidden]) {
      expect(SERVER_INSTRUCTIONS.toLowerCase()).not.toContain(banned);
    }
  });

  it('says form submissions are readable through the tools, not only in the editor', () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/list_form_records/);
    expect(SERVER_INSTRUCTIONS).not.toMatch(/readable in the pepita editor\)/);
  });
});

/**
 * ⛔ THE ONE PROACTIVE RULE, AND THE TWO PROPERTIES THAT KEEP IT FROM NAGGING.
 *
 * This text is re-sent on EVERY session and the model has no memory of last week's
 * "no", so anything phrased as a standing duty re-opens a settled question forever.
 * Two things stop that, and losing either one turns the rule into nagging:
 *
 *   1. A MOMENT, not a condition. It fires before the first CHANGE to a site in a
 *      conversation — a natural boundary the model can see in the transcript. Tying
 *      it to `initialize` would be worse than useless: the tail shows a fresh
 *      handshake before nearly every call, so "once per session" there means once
 *      per tool call.
 *   2. A decline ends it. Within a conversation that is reliable — the "no" is in
 *      the transcript, which the model reads on every turn.
 *
 * ⛔ ACROSS conversations nothing here can help, and that is accepted rather than
 * unsolved: there is no session id (the server issues none, by design) and the only
 * identity per request is the USER's OAuth grant. A durable per-site flag was
 * designed and deliberately NOT built — a permanent, invisible, team-wide setting
 * created by a passing remark is a worse failure than one redundant question. If
 * real use says otherwise, it will also say whether it belongs to the user or the
 * site.
 *
 * It is ONE rule and not two on purpose. "Analyse the site" and "offer collections"
 * are the same act — a hand-repeated list is exactly a thing the site does by hand
 * that pepita does for it — and two rules would cost the always-loaded text twice
 * and fire at two different moments.
 */
describe('the proactive rule', () => {
  it('fires at a moment, before the first change — not on noticing something', () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/BEFORE your first change/);
  });

  it('names what to look for concretely, so it is not a vague instruction to advise', () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/repeated in the markup/);
    expect(SERVER_INSTRUCTIONS).toMatch(/confirmation email/);
  });

  it('says it once and drops it when declined', () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/say so ONCE/);
    expect(SERVER_INSTRUCTIONS).toMatch(/do not\s+raise it again/);
  });

  it('stays inside the always-loaded budget', () => {
    // The cap is asserted above too; this one exists so a future edit to THIS rule
    // fails here, next to the reason, rather than in a test about something else.
    expect(SERVER_INSTRUCTIONS.length).toBeLessThan(2900);
  });

  // Before sign-in, a site is held only by its key: a model that repeats it in
  // a reply hands the site to whoever reads the conversation, and one that never
  // gives the claim link leaves the person nothing to keep.
  it('says a site can be built before sign-in, how its key is kept, and how it is claimed', () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/not signed in can still have ONE site built/);
    expect(SERVER_INSTRUCTIONS).toMatch(/site_key on every call/);
    expect(SERVER_INSTRUCTIONS).toMatch(/never write it out/);
    expect(SERVER_INSTRUCTIONS).toMatch(/claim link in every reply/);
    expect(SERVER_INSTRUCTIONS).toContain('claim_site');
  });
});

/**
 * ⛔ SHOW, DO NOT ONLY DESCRIBE.
 *
 * The gap this closes: a model builds something, cannot see it, describes it,
 * and the description is what the owner has to trust. Without a way to address
 * one page, the best it could offer is "open your editor and look around".
 *
 * `?page=` gives it a precise one. The instruction is deliberately about the ACT
 * (give a link, not a description) rather than about the URL's shape, because a
 * model that only learns the shape uses it when asked and not when it matters.
 */
describe('the look-at-it link', () => {
  it('tells the model to hand over a link rather than a description', () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/LINK to what you changed, not only a description/);
  });

  it('carries the page parameter, since a bare editor link lands nowhere in particular', () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/editor\?page=/);
  });
});
