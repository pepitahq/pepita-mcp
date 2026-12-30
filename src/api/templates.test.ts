import { describe, expect, it } from 'vitest';
import { makePepitaApi } from '../api';

/** fetchImpl stub: replies from a route table, records every request. */
function stubApi(routes: Record<string, { status: number; body: unknown }>) {
  const calls: Array<{ method: string; url: string; body: unknown }> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ method, url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
    const hit = routes[`${method} ${new URL(String(url)).pathname}`];
    if (!hit) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify(hit.body), { status: hit.status });
  }) as typeof fetch;
  return { calls, api: makePepitaApi({ apiBase: 'https://app.test', token: 'tok', fetchImpl }) };
}

const META = {
  id: 't1', name: 'contact', sha: 'sha1', sizeBytes: 10, createdAt: 1,
  subject: 'Thanks!', from: 'info', fromName: 'acme', toField: 'email', replyTo: ''
};

describe('PepitaApi template methods', () => {
  it('lists templates', async () => {
    const { api } = stubApi({ 'GET /api/v1/sites/acme/templates/email': { status: 200, body: { templates: [META] } } });
    expect(await api.listTemplates('acme')).toEqual([META]);
  });

  it('reads one template with its html', async () => {
    const { api } = stubApi({ 'GET /api/v1/sites/acme/templates/email/t1': { status: 200, body: { ...META, html: '<p>hi</p>' } } });
    expect((await api.readTemplate('acme', 't1')).html).toBe('<p>hi</p>');
  });

  it('creates a template (html optional — server seeds the starter)', async () => {
    const { api, calls } = stubApi({
      'POST /api/v1/sites/acme/templates/email': { status: 201, body: { id: 't2', name: 'signup', sha: 's', subject: 'Thanks for your message!', from: 'info', fromName: 'acme', toField: 'email', replyTo: '' } }
    });
    const r = await api.createTemplate('acme', 'signup');
    expect(r.id).toBe('t2');
    expect(calls[0].body).toEqual({ name: 'signup' });
  });

  it('update resolves ok on 200', async () => {
    const { api } = stubApi({ 'PUT /api/v1/sites/acme/templates/email/t1': { status: 200, body: { sha: 'sha2' } } });
    const r = await api.updateTemplate('acme', 't1', { content: '<p>x</p>', expectedSha: 'sha1' });
    expect(r).toEqual({ ok: true, sha: 'sha2' });
  });

  it('update body never carries a toField key — the recipient field is not client-settable', async () => {
    const { api, calls } = stubApi({ 'PUT /api/v1/sites/acme/templates/email/t1': { status: 200, body: { sha: 'sha2' } } });
    await api.updateTemplate('acme', 't1', {
      content: '<p>x</p>',
      expectedSha: 'sha1',
      subject: 'Hi',
      from: 'info',
      fromName: 'Acme'
    });
    expect(calls[0].body).not.toHaveProperty('toField');
  });

  it('update RESOLVES (not throws) with the current state on a 409', async () => {
    const conflict = {
      currentContent: '<p>server</p>', currentSha: 'shaS', currentSubject: 'S',
      currentFrom: 'info', currentFromName: 'acme', currentToField: 'email', currentReplyTo: ''
    };
    const { api } = stubApi({ 'PUT /api/v1/sites/acme/templates/email/t1': { status: 409, body: conflict } });
    const r = await api.updateTemplate('acme', 't1', { content: '<p>mine</p>', expectedSha: 'stale' });
    expect(r).toEqual({ ok: false, conflict });
  });

  it('update still throws on other failures', async () => {
    const { api } = stubApi({ 'PUT /api/v1/sites/acme/templates/email/t1': { status: 413, body: {} } });
    await expect(api.updateTemplate('acme', 't1', { content: 'x', expectedSha: 's' })).rejects.toThrow('413');
  });

  it('deletes a template', async () => {
    const { api, calls } = stubApi({ 'DELETE /api/v1/sites/acme/templates/email/t1': { status: 200, body: { deleted: true } } });
    await api.deleteTemplate('acme', 't1');
    expect(calls[0].method).toBe('DELETE');
  });
});
