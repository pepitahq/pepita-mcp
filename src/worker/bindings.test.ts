import { describe, expect, it } from 'vitest';
// Read as text by Vite (`?raw`); src/worker/testing/raw.d.ts types it, since this
// worker's types are workerd's and have no `node:fs`.
import wrangler from '../../wrangler.toml?raw';

/**
 * THE MCP REACHES SITES ONLY THROUGH THE APP'S ROUTES.
 *
 * Every permission check lives in the app's routes, so a tool can do only what
 * its person's role allows because it has no other way in. A Durable Object,
 * database or bucket binding here would be a second way in that no check guards. This pins
 * the absence in the config itself, so adding one fails here first.
 *
 * Not a TOML parser: comments are stripped and the table headers and keys are
 * matched, which is all a binding can be declared as.
 */
const toml = wrangler
  .split('\n')
  .map((line) => line.replace(/#.*$/, ''))
  .join('\n');

describe('wrangler.toml', () => {
  for (const key of ['durable_objects', 'd1_databases', 'r2_buckets']) {
    it(`declares no ${key}`, () => {
      expect(toml).not.toMatch(new RegExp(`^\\s*\\[{1,2}\\s*${key}\\b`, 'm'));
      expect(toml).not.toMatch(new RegExp(`^\\s*${key}\\s*=`, 'm'));
      expect(toml).not.toMatch(new RegExp(`\\b${key}\\s*=`));
    });
  }

  it('still reaches the app through its service binding', () => {
    expect(toml).toMatch(/^\[\[services\]\]\s*\nbinding = "APP"/m);
  });
});
