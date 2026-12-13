/** Tests only (vitest.config.ts): what the OAuth provider imports from
 *  `cloudflare:workers`. It checks `instanceof WorkerEntrypoint` for class
 *  handlers; pepita's handlers are plain objects, so an empty class is enough. */
export class WorkerEntrypoint {}
