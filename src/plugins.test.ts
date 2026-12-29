import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SERVER_VERSION } from './mcp/version';

const url = (f: string) => new URL(`../${f}`, import.meta.url);
const json = (f: string) => JSON.parse(readFileSync(url(f), 'utf8'));

/** Each platform's manifests and server configs, relative to `plugins/<platform>/`. */
const PLATFORMS: Record<string, { manifests: string[]; servers: string[] }> = {
  claude: { manifests: ['.claude-plugin/plugin.json'], servers: ['.mcp.json'] },
  openai: { manifests: ['plugin.json', '.codex-plugin/plugin.json'], servers: ['mcp.json'] }
};

/** Copied into every folder: a directory takes one folder and refuses links out of it. */
const SHARED = ['skills/pepita/SKILL.md', 'assets/icon.png', 'LICENSE'];

const names = Object.keys(PLATFORMS);

describe('the plugins', () => {
  it('has every platform folder listed here', () => {
    const folders = readdirSync(url('plugins/'), { withFileTypes: true }).filter((e) => e.isDirectory());
    expect(folders.map((e) => e.name).sort()).toEqual([...names].sort());
  });

  it('carries the same skill, icon and license on every platform', () => {
    for (const file of SHARED) {
      const want = readFileSync(url(`plugins/${names[0]}/${file}`));
      for (const p of names) expect(readFileSync(url(`plugins/${p}/${file}`)).equals(want), `${p}/${file}`).toBe(true);
    }
  });

  it('has the same name, version and description in every manifest', () => {
    const pick = ({ name, version, description }: Record<string, string>) => ({ name, version, description });
    const all = names.flatMap((p) => PLATFORMS[p].manifests.map((m) => `plugins/${p}/${m}`));
    for (const f of all) expect(pick(json(f)), f).toEqual(pick(json(all[0])));
  });

  it('carries the version of the server', () => {
    expect(json('plugins/claude/.claude-plugin/plugin.json').version).toBe(SERVER_VERSION);
  });

  it('points every platform at the server in server.json', () => {
    const want = json('server.json').remotes[0].url;
    for (const p of names)
      for (const s of PLATFORMS[p].servers) expect(json(`plugins/${p}/${s}`).mcpServers.pepita.url, `${p}/${s}`).toBe(want);
  });
});
