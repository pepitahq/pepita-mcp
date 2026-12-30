import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PepitaApi } from '../../platform';
import { GUIDE_TOPICS } from '../guide.js';
import { fail, ok } from './result.js';

export function registerGuideTools(server: McpServer, client: PepitaApi): void {
  server.registerTool(
    'get_building_guide',
    {
      title: 'How to build on pepita',
      description:
        'REQUIRED READING before writing forms, confirmation emails, video markup, content collections, ' +
        '_headers or _redirects on a pepita site. Returns the exact rules for the topic. Call it FIRST: ' +
        'a wrong guess usually fails silently. ' +
        'Docs: https://pepita.dev/developers/#get_building_guide',
      inputSchema: { topic: z.enum(GUIDE_TOPICS) },
      annotations: { title: 'How to build on pepita', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ topic }) => {
      // The text is served by pepita, beside the contracts its in-editor AI uses.
      try {
        return ok(await client.buildingGuide(topic));
      } catch {
        return fail(`get_building_guide could not load the "${topic}" guide just now. Try again in a moment.`);
      }
    }
  );
}
