import { describe, expect, it } from 'vitest';
import { cleanClientName, encodeMcpConsentClient, signMcpConsent, verifyMcpConsent } from './consent';

// THE SAME VECTOR IS PINNED ON pepita's SIDE, where the signature is verified.
// The two halves of this hand-off live in two repositories, so this fixed
// answer is what fails the side that changes alone.
describe('the cross-repo consent vector', () => {
  const client = 'eyJuYW1lIjoiQ2xhdWRlIiwicmVkaXJlY3RVcmkiOiJodHRwczovL2NsYXVkZS5haS9hcGkvbWNwL2F1dGhfY2FsbGJhY2sifQ';
  const sig = 'Ris9MavSlhHzd0wMWXOuGj6FIkhD9N0vq3cKYO6OWzg';

  it('encodes the client', () => {
    expect(encodeMcpConsentClient({ name: 'Claude', redirectUri: 'https://claude.ai/api/mcp/auth_callback' })).toBe(client);
  });

  it('signs it', async () => {
    expect(await signMcpConsent('test-secret', 'state-123', client)).toBe(sig);
  });
});

describe('verifyMcpConsent', () => {
  const c = encodeMcpConsentClient({ name: 'App', redirectUri: 'https://example.com/cb' });

  it('accepts its own signature', async () => {
    const sig = await signMcpConsent('s', 'st', c);
    expect(await verifyMcpConsent('s', 'st', c, sig)).toEqual({ name: 'App', redirectUri: 'https://example.com/cb' });
  });

  it('refuses another state, secret or client', async () => {
    const sig = await signMcpConsent('s', 'st', c);
    expect(await verifyMcpConsent('s', 'other', c, sig)).toBeNull();
    expect(await verifyMcpConsent('x', 'st', c, sig)).toBeNull();
    const c2 = encodeMcpConsentClient({ name: 'Claude', redirectUri: 'https://example.com/cb' });
    expect(await verifyMcpConsent('s', 'st', c2, sig)).toBeNull();
  });
});

describe('cleanClientName', () => {
  it('makes one short line', () => {
    expect(cleanClientName('a\nb\t c')).toBe('a b c');
    expect(cleanClientName('x'.repeat(100))).toHaveLength(60);
    expect(cleanClientName(undefined)).toBe('');
  });
});
