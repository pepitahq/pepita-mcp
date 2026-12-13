import { describe, expect, it } from 'vitest';
import {
  MAX_REDIRECT_RULES,
  matchRedirect,
  parseRedirectsFile,
  redirectsWriteNote,
  type RedirectRule
} from './redirects';

const rulesOf = (text: string): RedirectRule[] => parseRedirectsFile(text).rules;

describe('parseRedirectsFile', () => {
  it('reads a rule that hands a path off to another site', () => {
    expect(rulesOf('/pay/*  https://pay.example.com/pay/:splat  302')).toEqual([
      {
        source: '/pay/',
        splat: true,
        destination: 'https://pay.example.com/pay/:splat',
        status: 302
      }
    ]);
  });

  it('defaults to 302', () => {
    expect(rulesOf('/a /b')[0].status).toBe(302);
  });

  it('skips comments and blank lines, and accepts CRLF and tabs', () => {
    expect(rulesOf('# moved pages\r\n\r\n/a\t/b\t301\r\n')).toEqual([
      { source: '/a', splat: false, destination: '/b', status: 301 }
    ]);
  });

  it.each([
    ['a /b', 'must start with "/"'],
    ['/a*b /c', 'last character'],
    ['/a/*/* /c', 'last character'],
    ['/haz/:id /c', 'placeholder'],
    ['/a?x=1 /b', 'query'],
    ['/.well-known/x /b', '.well-known'],
    ['/a //evil.example', 'protocol-relative'],
    ['/a /\\evil.example', 'protocol-relative'],
    ['/a ftp://h/x', 'http'],
    ['/go/* https://:splat', 'after the host'],
    ['/go/* https://x.example/:splat/:splat', 'once'],
    ['/a https://x.example/:splat', 'needs a "*"'],
    ['/a/* /b/:id', 'placeholder'],
    ['/a /b 200', 'status'],
    ['/a /b 404', 'status'],
    ['/a /b abc', 'status'],
    ['/a', 'source destination'],
    ['/a /b 301 extra', 'source destination'],
    ['/a /a', 'forever'],
    ['/a/* /a/:splat', 'forever']
  ])('drops %s, saying why', (line, reason) => {
    const { rules, warnings } = parseRedirectsFile(line);
    expect(rules).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Line 1');
    expect(warnings[0].toLowerCase()).toContain(reason.toLowerCase());
  });

  it('keeps the good lines around a bad one and numbers the bad one', () => {
    const { rules, warnings } = parseRedirectsFile('/a /b\n/c*d /e\n/f /g');
    expect(rules.map((r) => r.source)).toEqual(['/a', '/f']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Line 2');
  });

  it(`keeps the first ${MAX_REDIRECT_RULES} rules and says so once`, () => {
    const text = Array.from({ length: MAX_REDIRECT_RULES + 5 }, (_, i) => `/p${i} /q${i}`).join('\n');
    const { rules, warnings } = parseRedirectsFile(text);
    expect(rules).toHaveLength(MAX_REDIRECT_RULES);
    expect(warnings).toHaveLength(1);
  });

  it('drops a line over the length limit', () => {
    const { rules, warnings } = parseRedirectsFile(`/a /${'x'.repeat(1000)}`);
    expect(rules).toEqual([]);
    expect(warnings[0]).toContain('1000');
  });

  it('stores a non-ASCII source the way a browser sends it', () => {
    expect(rulesOf('/rólunk /about 301')[0].source).toBe('/r%C3%B3lunk');
  });

  it('never stores a non-ASCII byte in a destination', () => {
    expect(rulesOf('/about /rólunk 301')[0].destination).toBe('/r%C3%B3lunk');
    expect(rulesOf('/a https://példa.hu/b')[0].destination).toMatch(/^[\x20-\x7e]+$/);
  });
});

describe('matchRedirect', () => {
  const payments = rulesOf('/pay/* https://pay.example.com/pay/:splat 302');

  it('carries the rest of the path, dots and encoded slashes included', () => {
    expect(matchRedirect(payments, '/pay/eyJhIjoi.abc123', '')).toEqual({
      status: 302,
      location: 'https://pay.example.com/pay/eyJhIjoi.abc123'
    });
    expect(matchRedirect(payments, '/pay/a%2Fb', '')?.location).toBe(
      'https://pay.example.com/pay/a%2Fb'
    );
  });

  it('keeps the query string', () => {
    expect(matchRedirect(payments, '/pay/abc', '?utm=x')?.location).toBe(
      'https://pay.example.com/pay/abc?utm=x'
    );
  });

  it('joins onto a destination query with "&"', () => {
    expect(matchRedirect(rulesOf('/a /b?ref=old'), '/a', '?utm=x')?.location).toBe('/b?ref=old&utm=x');
  });

  it('puts the query before the destination fragment', () => {
    expect(matchRedirect(rulesOf('/a /b#top'), '/a', '?utm=x')?.location).toBe('/b?utm=x#top');
    expect(matchRedirect(rulesOf('/c /d?k=1#top'), '/c', '?utm=x')?.location).toBe('/d?k=1&utm=x#top');
  });

  it('is an exact match without a "*"', () => {
    const r = rulesOf('/old /new');
    expect(matchRedirect(r, '/old', '')).not.toBeNull();
    expect(matchRedirect(r, '/old/', '')).toBeNull();
    expect(matchRedirect(r, '/older', '')).toBeNull();
  });

  it('lets the first matching rule win', () => {
    const r = rulesOf('/a/* /first/:splat\n/a/b /second');
    expect(matchRedirect(r, '/a/b', '')?.location).toBe('/first/b');
  });

  it('never redirects /.well-known, whatever the rules say', () => {
    const r = rulesOf('/* /new/:splat');
    expect(matchRedirect(r, '/.well-known/assetlinks.json', '')).toBeNull();
    expect(matchRedirect(r, '/.well-known', '')).toBeNull();
    expect(matchRedirect(r, '/x', '')?.location).toBe('/new/x');
  });

  it('refuses a substitution that would send the visitor to another site', () => {
    const r = rulesOf('/r/* /:splat');
    expect(matchRedirect(r, '/r//evil.example', '')).toBeNull();
    expect(matchRedirect(r, '/r/fine', '')?.location).toBe('/fine');
  });

  it('treats "$" in the path as text, not as substitution syntax', () => {
    expect(matchRedirect(payments, '/pay/a$&b$1', '')?.location).toBe(
      'https://pay.example.com/pay/a$&b$1'
    );
  });

  it('matches a non-ASCII rule against the encoded request path', () => {
    expect(matchRedirect(rulesOf('/rólunk /about 301'), '/r%C3%B3lunk', '')).toEqual({
      status: 301,
      location: '/about'
    });
  });
});

describe('redirectsWriteNote', () => {
  it('says nothing about any other file, including a nested _redirects', () => {
    expect(redirectsWriteNote('index.html', '/a /b')).toBe('');
    expect(redirectsWriteNote('docs/_redirects', '/a /b')).toBe('');
  });

  it('counts the rules and says when they apply', () => {
    const note = redirectsWriteNote('_redirects', '/a /b\n/c /d');
    expect(note).toContain('2 redirect rules');
    expect(note).toContain('published');
  });

  it('names every ignored line', () => {
    const note = redirectsWriteNote('_redirects', '/a /b\n/c*d /e\n/f /g 200');
    expect(note).toContain('1 redirect rule ');
    expect(note).toContain('Line 2');
    expect(note).toContain('Line 3');
  });
});

