# Plugins

pepita's plugin, packaged for each platform that lists it. Every package connects to the same hosted server, `https://mcp.pepita.dev/mcp`, and carries the same skills: `pepita` for working on a site, and `pepita-setup` for the first one.

| Folder | Platform | Manifest |
|---|---|---|
| [`claude/`](claude/) | Claude Code and Anthropic's directory | `.claude-plugin/plugin.json`, `.mcp.json` |
| [`openai/`](openai/) | Codex and OpenAI's plugin directory | `.codex-plugin/plugin.json`, `.mcp.json` |

Each folder is complete on its own, because directories take one folder and refuse links that leave it. So the skills, icon and license are copies. Change them in every folder at once: `src/plugins.test.ts` fails when they differ, or when a name, version, description or server address does.

## The OpenAI package

It uses OpenAI's Codex format, not the portable Agent Plugins one, which has a `plugin.json` and `mcp.json` at the root. OpenAI's directory requires the sign-in endpoints under `extensions` in the server config, and Codex (seen in 0.180.0) drops a server that carries `extensions` in the portable format: the plugin installs with no tools and no error ([openai/codex#53658](https://github.com/openai/codex/issues/53658)). In the Codex format it keeps the server. Don't add a root `plugin.json`: Codex then reads the package as portable and the server disappears again. The portable format also has a 64,000-byte limit on tool definitions, which hides some of the tools.

The same ZIP works for installing and for the directory. Make it from inside the folder, so the manifest is at the root of the ZIP:

```bash
cd plugins/openai && zip -r ../../pepita-openai.zip . -x '.DS_Store'
```

Raise the version for every ZIP: Codex caches an installed plugin by its version.

## Adding a platform

1. Create `plugins/<platform>/` with the manifest that platform asks for.
2. Copy `skills/`, `assets/` and `LICENSE` from another folder.
3. Add its manifest and server config to the lists in `src/plugins.test.ts`, and a row to the table above.
