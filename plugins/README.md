# Plugins

pepita's plugin, packaged for each platform that lists it. Every package connects to the same hosted server, `https://mcp.pepita.dev/mcp`, and carries the same skill.

| Folder | Platform | Manifest |
|---|---|---|
| [`claude/`](claude/) | Claude Code and Anthropic's directory | `.claude-plugin/plugin.json`, `.mcp.json` |
| [`openai/`](openai/) | Codex and OpenAI's plugin directory | `plugin.json`, `mcp.json`, `.codex-plugin/plugin.json` |

Each folder is complete on its own, because directories take one folder and refuse links that leave it. So the skill, icon and license are copies. Change them in every folder at once: `src/plugins.test.ts` fails when they differ, or when a name, version, description or server address does.

## Adding a platform

1. Create `plugins/<platform>/` with the manifest that platform asks for.
2. Copy `skills/`, `assets/` and `LICENSE` from another folder.
3. Add its manifest and server config to the lists in `src/plugins.test.ts`, and a row to the table above.
