# Changelog

All notable changes to the pepita MCP server. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- Shorter tool descriptions, so clients that limit the size of the tool list can show every tool. What the tools do is unchanged.

## [0.32.3] - 2026-12-30

### Added

- The plugins carry a second skill, `pepita-setup`, for a first site.

### Fixed

- **OpenAI plugin:** Codex installed the plugin without its tools, because it dropped the server's entry. The package now uses OpenAI's Codex format, which Codex loads.

## [0.32.2] - 2026-12-29

### Security

- **OAuth provider 1.4.2:** every sign-in is bound to `https://mcp.pepita.dev/mcp`, and only S256 PKCE is accepted. A malformed sign-in request gets a 400, or an OAuth error sent back to the client, instead of a server error. Existing sign-ins keep working.

## [0.32.1] - 2026-12-29

### Added

- Plugins for Claude and OpenAI in `plugins/`, one folder per platform. Each bundles the hosted server and a skill. The repository is also a Claude Code marketplace.
- `/.well-known/openai-apps-challenge` answers OpenAI's domain check for the plugin directory.

### Changed

- Every tool now states `readOnlyHint`, `destructiveHint` and `openWorldHint`. `openWorldHint` is true for a tool that fetches an outside address, or that changes at once what the public can open or receive.
- `write_content_file` is now marked destructive, because it replaces the whole file.

### Fixed

- **Sign-in:** an app on your computer, such as Claude Code, can finish signing in on a different local port than the one it registered. 0.32.0 answered "invalid state".

## [0.32.0] - 2026-12-13

### Changed

- The server's source is now public in this repository, under the MIT License. Earlier versions were developed privately.
- `get_building_guide` returns the guide served by pepita's API. If the guide can't be loaded, the tool now answers with an error that names the topic and says to try again. Before, the text was bundled into the server. The guide's text is unchanged.

### Security

- **Sign-in:** the callback checks the OAuth request it carries before it redeems the sign-in code. It also sends that request's `state` with the code, and pepita refuses a code redeemed for any other sign-in.
- **API paths:** the API client refuses a path with an empty, `.` or `..` segment, so a name or id can't reach a route that no tool offers. It also never follows a redirect.
- **Batches:** a JSON-RPC batch may hold at most 20 messages.
- **Logs:** the request log escapes the caller-supplied method, tool name and site.

The tools, their descriptions and the server instructions are unchanged from 0.31.0.
