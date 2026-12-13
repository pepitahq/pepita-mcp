import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The OAuth provider imports `cloudflare:workers`, which only workerd can
    // load. Inlining the library lets the alias below stand in for it, so
    // unauthenticated.test.ts can run the real provider.
    server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
    alias: {
      'cloudflare:workers': fileURLToPath(new URL('./src/worker/testing/cloudflare-workers.ts', import.meta.url))
    }
  }
});
