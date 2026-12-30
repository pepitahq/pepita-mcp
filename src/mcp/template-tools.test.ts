import { describe, expect, it } from 'vitest';
import { PepitaHttpError, type PepitaApi } from '../platform';
import {
  runDeleteEmailTemplate,
  runDeleteEmailTemplateImage,
  runListEmailTemplateImages,
  runListEmailTemplates,
  runReadEmailTemplate,
  runSaveEmailTemplate,
  runWriteEmailTemplate,
  type WriteEmailTemplateArgs
} from './template-tools';

const META = {
  id: 't1', name: 'contact', sha: 'sha1', sizeBytes: 10, createdAt: 1,
  subject: 'Thanks!', from: 'info', fromName: 'acme', toField: 'email', replyTo: ''
};

/** Only the five template methods matter; everything else throws if touched. */
function fakeClient(overrides: Partial<PepitaApi>): PepitaApi {
  return new Proxy({} as PepitaApi, {
    get(_, prop) {
      const o = overrides as Record<string | symbol, unknown>;
      if (prop in o) return o[prop];
      return () => { throw new Error(`unexpected call: ${String(prop)}`); };
    }
  });
}

describe('write_email_template (upsert by form name)', () => {
  it('creates when no template matches, then applies the envelope', async () => {
    const puts: unknown[] = [];
    const client = fakeClient({
      listTemplates: async () => [],
      createTemplate: async (_s, name) => ({ id: 't9', name, sha: 'sha-new', subject: 'Thanks for your message!', from: 'info', fromName: 'acme', toField: 'email', replyTo: '' }),
      updateTemplate: async (_s, _id, body) => { puts.push(body); return { ok: true as const, sha: 'sha-2' }; }
    });
    const out = await runWriteEmailTemplate(client, {
      slug: 'acme', form_name: 'signup', html: '<p>hi {{name}}</p>', subject: 'Welcome!'
    });
    expect(out).toContain('signup');
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatchObject({ content: '<p>hi {{name}}</p>', subject: 'Welcome!', expectedSha: 'sha-new' });
  });

  it('creating with NO html keeps the server-seeded starter (no PUT)', async () => {
    const client = fakeClient({
      listTemplates: async () => [],
      createTemplate: async () => ({ id: 't9', name: 'signup', sha: 's', subject: 'Thanks for your message!', from: 'info', fromName: 'acme', toField: 'email', replyTo: '' })
    });
    const out = await runWriteEmailTemplate(client, { slug: 'acme', form_name: 'signup' });
    expect(out).toContain('starter');
    // The sha rides back so a refining update needs no round-trip…
    expect(out).toContain('sha: s');
    // …and the display name pepita actually stored is named, because with no
    // from_name it is the site's own name — what the guide says never to ship.
    expect(out).toContain('"acme"');
  });

  // The PUT is a FULL overwrite, so any envelope write must restate the body.
  // These two cases are the ones where getting that wrong destroys content
  // while reporting success.
  it('creating with an envelope and NO html PUTs the seeded starter, never an empty body', async () => {
    const puts: Array<{ content: string }> = [];
    const client = fakeClient({
      listTemplates: async () => [],
      createTemplate: async () => ({ id: 't9', name: 'signup', sha: 'sha-new', subject: 'Thanks for your message!', from: 'info', fromName: 'acme', toField: 'email', replyTo: '' }),
      readTemplate: async () => ({ ...META, id: 't9', name: 'signup', sha: 'sha-new', html: '<p>the seeded starter</p>' }),
      updateTemplate: async (_s, _id, body) => { puts.push(body); return { ok: true as const, sha: 'sha-2' }; }
    });
    const out = await runWriteEmailTemplate(client, {
      slug: 'acme', form_name: 'signup', subject: 'Thanks {{name}}!', from_name: 'Acme Kft.'
    });
    expect(puts).toHaveLength(1);
    expect(puts[0].content).toBe('<p>the seeded starter</p>');
    expect(puts[0]).toMatchObject({ subject: 'Thanks {{name}}!', fromName: 'Acme Kft.', expectedSha: 'sha-new' });
    // The message may only claim the starter body if the starter is what is stored.
    expect(out).toContain('starter');
    expect(out).toContain('sha: sha-2');
    expect(out).toContain('"Acme Kft."');
  });

  it('an envelope-only update re-sends the CURRENT body rather than blanking it', async () => {
    const puts: Array<{ content: string }> = [];
    const client = fakeClient({
      listTemplates: async () => [META],
      readTemplate: async () => ({ ...META, html: '<p>the live body</p>' }),
      updateTemplate: async (_s, _id, body) => { puts.push(body); return { ok: true as const, sha: 'sha-2' }; }
    });
    const out = await runWriteEmailTemplate(client, {
      slug: 'acme', form_name: 'contact', subject: 'New subject', expected_sha: 'sha1'
    });
    expect(puts).toHaveLength(1);
    expect(puts[0].content).toBe('<p>the live body</p>');
    expect(puts[0]).toMatchObject({ subject: 'New subject', expectedSha: 'sha1' });
    // No sha in the reply any more, deliberately: an update writes the working
    // copy, so the saved copy's sha did not move — quoting one would suggest
    // something went out.
    expect(out).toMatch(/working copy/i);
  });

  it('updating an existing template SUCCEEDS without expected_sha, and says a Save is pending', async () => {
    // An update writes the WORKING COPY, which is CRDT-merged — there is no
    // version to assert against, and the sha a caller reads describes the SAVED
    // copy, which the write does not touch. Requiring one here while the server
    // ignores it is a promise kept in one place and broken in the other. CAS
    // lives on Save.
    const puts: Array<Record<string, unknown>> = [];
    const client = fakeClient({
      listTemplates: async () => [META],
      updateTemplate: async (_s, _id, body) => {
        puts.push(body as Record<string, unknown>);
        return { ok: true as const, sha: 'sha-2' };
      }
    });
    const out = await runWriteEmailTemplate(client, {
      slug: 'acme',
      form_name: 'contact',
      html: '<p>x</p>'
    });
    // The current sha stands in — the compat path (a template with no working copy)
    // still writes the saved copy and needs one.
    expect(puts[0]).toMatchObject({ expectedSha: META.sha });
    expect(out).toMatch(/working copy/i);
    expect(out).toMatch(/Save/);
  });

  it('turns a create-path 400 into the naming rule, keeping the server text', async () => {
    const client = fakeClient({
      listTemplates: async () => [],
      createTemplate: async () => {
        throw new PepitaHttpError(400, 'POST /api/v1/sites/acme/templates/email → 400 {"message":"invalid template name"}');
      }
    });
    await expect(
      runWriteEmailTemplate(client, { slug: 'acme', form_name: 'Contact Form' })
    ).rejects.toThrow(/letters, digits[\s\S]*invalid template name/);
  });

  it('turns a create-path 409 into "read it and update instead"', async () => {
    const client = fakeClient({
      listTemplates: async () => [],
      createTemplate: async () => {
        throw new PepitaHttpError(409, 'POST /api/v1/sites/acme/templates/email → 409 {"message":"already exists"}');
      }
    });
    await expect(
      runWriteEmailTemplate(client, { slug: 'acme', form_name: 'contact' })
    ).rejects.toThrow(/read_email_template[\s\S]*expected_sha/);
  });

  it('write args carry no to_field and the PUT body never includes toField', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const client = fakeClient({
      listTemplates: async () => [META],
      readTemplate: async () => ({ ...META, html: '<p>x</p>' }),
      updateTemplate: async (_s, _id, body) => {
        calls.push(body as Record<string, unknown>);
        return { ok: true as const, sha: 'sha-2' };
      }
    });
    await runWriteEmailTemplate(client, {
      slug: 's', form_name: 'contact', html: '<p>x</p>', subject: 'S', expected_sha: 'sha1'
    } as WriteEmailTemplateArgs);
    expect(calls).toHaveLength(1);
    expect(Object.keys(calls[0])).not.toContain('toField');
  });

  it('surfaces a CAS conflict with the current state, instructively', async () => {
    const client = fakeClient({
      listTemplates: async () => [META],
      updateTemplate: async () => ({
        ok: false as const,
        conflict: { currentContent: '<p>server</p>', currentSha: 'shaS', currentSubject: 'S', currentFrom: 'info', currentFromName: 'acme', currentToField: 'email', currentReplyTo: '' }
      })
    });
    await expect(
      runWriteEmailTemplate(client, { slug: 'acme', form_name: 'contact', html: '<p>x</p>', expected_sha: 'stale' })
    ).rejects.toThrow(/shaS/);
  });
});

describe('runSaveEmailTemplate', () => {
  it('promotes the working copy', async () => {
    const saves: string[] = [];
    const client = fakeClient({
      listTemplates: async () => [META],
      saveTemplate: async (_s, id) => {
        saves.push(id);
        return { ok: true as const };
      }
    });
    const out = await runSaveEmailTemplate(client, 'acme', 'contact');
    expect(saves).toEqual([META.id]);
    expect(out).toMatch(/version people receive/i);
  });

  it('reports "nothing pending" as an OUTCOME, not a failure', async () => {
    // Saving twice is a reasonable thing to do, and the second one has not
    // failed at anything — throwing here would make an idempotent act look
    // broken to a model that would then try to "fix" it.
    const client = fakeClient({
      listTemplates: async () => [META],
      saveTemplate: async () => ({ ok: false as const, reason: 'nothing-to-save' })
    });
    await expect(runSaveEmailTemplate(client, 'acme', 'contact')).resolves.toMatch(
      /no unsaved edits/i
    );
  });

  it('raises a real failure, carrying the server text', async () => {
    const client = fakeClient({
      listTemplates: async () => [META],
      saveTemplate: async () => ({ ok: false as const, reason: 'someone else saved this template' })
    });
    await expect(runSaveEmailTemplate(client, 'acme', 'contact')).rejects.toThrow(/someone else/);
  });

  it('names the existing templates when the form is unknown', async () => {
    const client = fakeClient({ listTemplates: async () => [META] });
    await expect(runSaveEmailTemplate(client, 'acme', 'nope')).rejects.toThrow(/contact/);
  });
});

describe('the read/list/delete trio (by form name)', () => {
  it('lists with envelope summaries', async () => {
    const client = fakeClient({ listTemplates: async () => [META] });
    const out = await runListEmailTemplates(client, 'acme');
    expect(out).toContain('contact');
    expect(out).toContain('Thanks!');
  });

  it('reads by form name, returning body + sha for a later CAS write', async () => {
    const client = fakeClient({
      listTemplates: async () => [META],
      readTemplate: async () => ({ ...META, html: '<p>body</p>' })
    });
    const out = await runReadEmailTemplate(client, 'acme', 'contact');
    expect(out).toContain('<p>body</p>');
    expect(out).toContain('sha1');
  });

  it("read output states the fixed email-field recipient", async () => {
    const client = fakeClient({
      listTemplates: async () => [META],
      readTemplate: async () => ({ ...META, html: '<p>body</p>' })
    });
    const out = await runReadEmailTemplate(client, 'acme', 'contact');
    expect(out).toMatch(/recipient: the form's "email" field/);
    expect(out).not.toMatch(/recipient field:/);
  });

  it('read/delete of an unknown form name says which names exist', async () => {
    const client = fakeClient({ listTemplates: async () => [META] });
    await expect(runReadEmailTemplate(client, 'acme', 'nope')).rejects.toThrow(/contact/);
    await expect(runDeleteEmailTemplate(client, 'acme', 'nope')).rejects.toThrow(/contact/);
  });

  it('delete resolves with a confirmation naming the consequence', async () => {
    const deleted: string[] = [];
    const client = fakeClient({
      listTemplates: async () => [META],
      deleteTemplate: async (_s, id) => { deleted.push(id); }
    });
    const out = await runDeleteEmailTemplate(client, 'acme', 'contact');
    expect(deleted).toEqual(['t1']);
    expect(out).toMatch(/stop/i);
  });
});

describe('email template images (no upload tool — see the file header)', () => {
  it('lists images with a URL BUILT here, since the server answers {name, size} only', async () => {
    const client = fakeClient({
      listTemplates: async () => [META],
      templateImages: async () => [{ name: 'hero.jpg', size: 2048 }]
    });
    const out = await runListEmailTemplateImages(client, 'acme', 'contact');
    expect(out).toContain('hero.jpg');
    expect(out).toContain('2048');
    // If a future server change starts returning its own URL, printing that
    // one instead of this constructed one must be a deliberate switch, not a
    // silent drift — pinning the exact host+path is what forces the decision.
    expect(out).toContain('acme.pepita.page/__pepita/tpl/t1/hero.jpg');
  });

  it('says there is no upload tool when a template has no images yet', async () => {
    const client = fakeClient({
      listTemplates: async () => [META],
      templateImages: async () => []
    });
    const out = await runListEmailTemplateImages(client, 'acme', 'contact');
    // The absence of an upload tool is a DESIGN DECISION (a model has no
    // filesystem to hand bytes from), not a missing feature — the empty-state
    // message has to say so, or it reads as a bug to whoever hits it.
    expect(out).toMatch(/no upload tool/i);
  });

  it('listing images on an unknown form names the templates that DO exist', async () => {
    const client = fakeClient({ listTemplates: async () => [META] });
    await expect(runListEmailTemplateImages(client, 'acme', 'nope')).rejects.toThrow(/contact/);
  });

  it('deletes an image by the exact name given, and warns a live <img> could break', async () => {
    const calls: string[] = [];
    const client = fakeClient({
      listTemplates: async () => [META],
      removeTemplateImage: async (_s, _id, name) => { calls.push(name); }
    });
    const out = await runDeleteEmailTemplateImage(client, 'acme', 'contact', 'hero.jpg');
    expect(calls).toEqual(['hero.jpg']);
    // A silent "deleted" would leave the founder to discover the broken
    // reference on their own, later, with no link back to this action.
    expect(out).toMatch(/break/i);
  });

  it('deleting an image on an unknown form names the templates that DO exist', async () => {
    const client = fakeClient({ listTemplates: async () => [META] });
    await expect(runDeleteEmailTemplateImage(client, 'acme', 'nope', 'hero.jpg')).rejects.toThrow(/contact/);
  });
});
