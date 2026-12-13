import { describe, it, expect } from 'vitest';
import { runGetFormExportUrl, runGetFormRecordsCount, runGetFormRecords } from './form-tools';
import { FORM_COLLECTIONS_CAP, type FormRecordWire, type PepitaApi } from '../platform';

// Epoch SECONDS, which is what the column stores. A millisecond-scale fixture
// makes a missing ×1000 look correct.
const SECS = 1_785_000_000; // 2026-07-25T17:20:00.000Z

// A record exactly as the endpoint sends it — FormRecordWire, including the
// confirmation-email state. The two email fields are required by the type, and
// vitest would not have told us: only `tsc --noEmit` catches a fixture that has
// drifted from the wire shape it is standing in for.
const rec = (i: number): FormRecordWire => ({
  id: `r${i}`,
  data: { email: `p${i}@example.com` },
  branch: 'main',
  createdAt: SECS + i,
  emailEligible: true,
  emailOutcome: null
});

function fake(over: Partial<PepitaApi> = {}): PepitaApi {
  return {
    listFormCollections: async () => [{ name: 'contact', count: 2, lastAt: 2, firstAt: 1 }],
    // The whole collection, both sources at once — the shape the endpoint now
    // returns. Two sources deliberately: a single-source fixture cannot catch a
    // filter that does nothing.
    getFormRecords: async () => ({
      fields: ['email'],
      records: [rec(1), { ...rec(2), branch: 'editor' }]
    }),
    ...over
  } as unknown as PepitaApi;
}

describe('runGetFormRecordsCount', () => {
  it('names each form and how many it holds', async () => {
    const out = await runGetFormRecordsCount(fake(), 's');
    expect(out).toContain('contact');
    expect(out).toContain('2');
  });

  it('says so plainly when nothing has come in', async () => {
    const out = await runGetFormRecordsCount(fake({ listFormCollections: async () => [] }), 's');
    expect(out).toMatch(/no form submissions/i);
  });

  // Without this, the model reads "contact — 40 records", calls list_form_records,
  // gets nothing, and tells the founder their submissions are gone.
  it('says the counts are cross-source and that reading defaults to the editor', async () => {
    const out = await runGetFormRecordsCount(fake(), 's');
    expect(out).toMatch(/every source combined/i);
    expect(out).toMatch(/list_form_records/);
    expect(out).toMatch(/editor preview/i);
  });

  it('says the list is capped when exactly the maximum came back', async () => {
    const many = Array.from({ length: FORM_COLLECTIONS_CAP }, (_, i) => ({
      name: `f${i}`,
      count: 1,
      lastAt: 2,
      firstAt: 1
    }));
    const out = await runGetFormRecordsCount(fake({ listFormCollections: async () => many }), 's');
    expect(out).toMatch(/maximum/i);
  });

  it('does not claim a cap on a short list', async () => {
    expect(await runGetFormRecordsCount(fake(), 's')).not.toMatch(/maximum/i);
  });
});

describe('runGetFormRecords', () => {
  it('reads the editor source when neither live nor preview is given', async () => {
    const out = await runGetFormRecords(fake(), { slug: 's', form_name: 'contact' });
    expect(out).toContain('the editor preview');
    expect(out).toContain('p2@example.com'); // the editor row
    expect(out).not.toContain('p1@example.com'); // the live row
  });

  it('reads live when asked', async () => {
    const out = await runGetFormRecords(fake(), { slug: 's', form_name: 'contact', live: true });
    expect(out).toContain('the live site');
    expect(out).toContain('p1@example.com');
    expect(out).not.toContain('p2@example.com');
  });

  it('fetches exactly once — there is no paging left', async () => {
    let calls = 0;
    const api = fake({
      getFormRecords: async () => {
        calls++;
        return { fields: ['email'], records: [rec(1)] };
      }
    });
    await runGetFormRecords(api, { slug: 's', form_name: 'contact', live: true });
    expect(calls).toBe(1);
  });

  it('says so plainly when this source has none', async () => {
    const api = fake({
      getFormRecords: async () => ({ fields: ['email'], records: [rec(1)] })
    });
    // rec(1) is on 'main'; the default source is the editor preview.
    const out = await runGetFormRecords(api, { slug: 's', form_name: 'contact' });
    expect(out).toMatch(/No records/i);
  });

  it('renders the stored timestamp as a present-day instant, not January 1970', async () => {
    const out = await runGetFormRecords(fake(), { slug: 's', form_name: 'contact', live: true });
    expect(out).toContain('2026-');
    expect(out).not.toContain('1970-');
  });

  describe('over 100 records', () => {
    const many = Array.from({ length: 150 }, (_, i) => rec(i));
    const api = () => fake({ getFormRecords: async () => ({ fields: ['email'], records: many }) });

    it('answers with the count and no records, and tells the model to ask', async () => {
      // A tool result lands in the model's context, so several hundred
      // submissions there is expensive and rarely what was asked for. The tool
      // cannot prompt — the model relays the question.
      const out = await runGetFormRecords(api(), { slug: 's', form_name: 'contact', live: true });
      expect(out).toContain('150 records');
      expect(out).toContain('confirm_large');
      expect(out).not.toContain('p0@example.com');
    });

    it('names the export as the alternative to a wall of text', async () => {
      const out = await runGetFormRecords(api(), { slug: 's', form_name: 'contact', live: true });
      expect(out).toContain('get_form_export_url');
    });

    it('returns them all once the user has agreed', async () => {
      const out = await runGetFormRecords(api(), {
        slug: 's',
        form_name: 'contact',
        live: true,
        confirm_large: true
      });
      expect(out).toContain('p0@example.com');
      expect(out).toContain('p149@example.com');
    });

    it('does not gate a set at exactly the threshold', async () => {
      const exactly = Array.from({ length: 100 }, (_, i) => rec(i));
      const out = await runGetFormRecords(
        fake({ getFormRecords: async () => ({ fields: ['email'], records: exactly }) }),
        { slug: 's', form_name: 'contact', live: true }
      );
      expect(out).not.toContain('confirm_large');
      expect(out).toContain('p99@example.com');
    });
  });
});

describe('runGetFormExportUrl', () => {
  // json is the escape hatch for a collection too wide for xlsx/csv
  // (`form_fields_too_wide` has no columns to merge) — the runner must accept
  // it and forward it to the export-url endpoint like any other format.
  it('accepts json and forwards it in the request body', async () => {
    let body: unknown = null;
    const client = fake({
      json: (async (_path: string, init?: RequestInit) => {
        body = init?.body ? JSON.parse(init.body as string) : null;
        return { url: 'https://app.pepita.dev/export/abc', expiresAt: Date.now() + 900_000 };
      }) as PepitaApi['json']
    });
    const { url } = await runGetFormExportUrl(client, 's', 'contact', 'json', { live: true });
    expect(url).toBe('https://app.pepita.dev/export/abc');
    expect(body).toMatchObject({ format: 'json', branch: 'main' });
  });
});
