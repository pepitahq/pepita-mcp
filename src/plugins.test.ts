import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ANONYMOUS_TOOLS } from './mcp/anonymous';
import { SERVER_VERSION } from './mcp/version';

const url = (f: string) => new URL(`../${f}`, import.meta.url);
const json = (f: string) => JSON.parse(readFileSync(url(f), 'utf8'));

/** Each platform's manifests and server configs, relative to `plugins/<platform>/`. */
const PLATFORMS: Record<string, { manifests: string[]; servers: string[] }> = {
  claude: { manifests: ['.claude-plugin/plugin.json'], servers: ['.mcp.json'] },
  openai: { manifests: ['.codex-plugin/plugin.json'], servers: ['.mcp.json'] }
};

/** Copied into every folder: a directory takes one folder and refuses links out of it. */
const SHARED = ['skills/pepita/SKILL.md', 'skills/pepita-setup/SKILL.md', 'assets/icon.png', 'LICENSE'];

const names = Object.keys(PLATFORMS);

describe('the plugins', () => {
  it('has every platform folder listed here', () => {
    const folders = readdirSync(url('plugins/'), { withFileTypes: true }).filter((e) => e.isDirectory());
    expect(folders.map((e) => e.name).sort()).toEqual([...names].sort());
  });

  it('carries the same skills, icon and license on every platform', () => {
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

  it('keeps the OpenAI package in the Codex format, which loads a server that declares sign-in', () => {
    const files = readdirSync(url('plugins/openai/'));
    expect(files).not.toContain('plugin.json');
    expect(files).not.toContain('mcp.json');
    expect(json('plugins/openai/.codex-plugin/plugin.json').mcpServers).toBe('./.mcp.json');
    expect(json('plugins/openai/.mcp.json').mcpServers.pepita.extensions['com.openai'].auth.type).toBe('mixed');
  });

  it("stays within the OpenAI directory's limits", () => {
    const { interface: listing, extensions } = json('plugins/openai/.codex-plugin/plugin.json');
    expect(listing.shortDescription.length).toBeLessThanOrEqual(30);
    expect(listing.longDescription.length).toBeLessThanOrEqual(4000);
    expect(listing.defaultPrompt.length).toBeLessThanOrEqual(3);
    for (const p of listing.defaultPrompt) expect(p.length, p).toBeLessThanOrEqual(128);
    const { positive, negative } = extensions['com.openai'].review.test_cases;
    expect(positive).toHaveLength(5);
    expect(negative).toHaveLength(3);
  });

  it('names only tools the server has in its OpenAI review cases, one of them before sign-in', () => {
    const { positive } = json('plugins/openai/.codex-plugin/plugin.json').extensions['com.openai'].review.test_cases;
    const cases: string[][] = positive.map((c: { tools_triggered: string }) => c.tools_triggered.split(', '));
    const tools = readdirSync(url('src/mcp/tools/'), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .map((f) => readFileSync(url(`src/mcp/tools/${f}`), 'utf8'))
      .join('\n');
    for (const tool of cases.flat()) expect(tools.includes(`'${tool}'`), tool).toBe(true);
    expect(cases.some((c) => c.includes('create_site') && c.every((t) => ANONYMOUS_TOOLS.has(t)))).toBe(true);
  });

  it('names only tools the server has in its skills', () => {
    const server = readdirSync(url('src/mcp/'), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .map((f) => readFileSync(url(`src/mcp/${f}`), 'utf8'))
      .join('\n');
    for (const f of SHARED.filter((s) => s.endsWith('SKILL.md'))) {
      const used = readFileSync(url(`plugins/openai/${f}`), 'utf8').matchAll(/`([a-z]+(?:_[a-z]+)+)`/g);
      for (const [, tool] of used) expect(server.includes(`'${tool}'`), `${f}: ${tool}`).toBe(true);
    }
  });
});
