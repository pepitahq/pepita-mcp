import { describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { PepitaHttpError, type PepitaApi } from '../../platform';
import { registerGuideTools } from './guide';
import type { ToolResult } from './result';

function guideTool(client: Partial<PepitaApi>) {
  let handler!: (args: { topic: string }) => Promise<ToolResult>;
  const server = {
    registerTool(_name: string, _config: unknown, h: typeof handler) {
      handler = h;
    }
  };
  registerGuideTools(server as unknown as McpServer, client as PepitaApi);
  return handler;
}

describe('get_building_guide', () => {
  it('returns the text pepita serves, verbatim', async () => {
    const res = await guideTool({ buildingGuide: async (t) => `# ${t}\n\nbody` })({ topic: 'forms' });
    expect(res.isError).toBeUndefined();
    expect(res.content[0].text).toBe('# forms\n\nbody');
  });

  it('names the topic and says to retry when pepita has no answer', async () => {
    const res = await guideTool({
      buildingGuide: async () => {
        throw new PepitaHttpError(404, 'unknown guide topic: forms');
      }
    })({ topic: 'forms' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('"forms"');
    expect(res.content[0].text).toMatch(/try again/i);
  });

  it('says the same on a network failure, never an empty guide', async () => {
    const res = await guideTool({
      buildingGuide: async () => {
        throw new TypeError('fetch failed');
      }
    })({ topic: 'video' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('"video"');
  });
});
