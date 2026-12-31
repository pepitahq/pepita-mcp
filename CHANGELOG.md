# Changelog

All notable changes to the pepita MCP server. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.33.7] - 2026-12-31

### Changed

- **`write_content_template` is marked open-world**, because a new template or layout is saved at once and can change public pages.

## [0.33.6] - 2026-12-31

### Changed

- **The server instructions and the plugin skills describe only pepita.** They no longer mention other tools or services, or tell the assistant which to use, and they say they apply only to sites hosted on pepita.
- **`update_preview`, `save_email_template` and `save_content_template` are marked destructive**, because each replaces the version people get. A client may ask before calling them.

## [0.33.5] - 2026-12-31

### Changed

- **OpenAI plugin:** the first review test case lists the account's sites again, instead of building a site before sign-in. The plugin itself works as before.

## [0.33.4] - 2026-12-31

### Changed

- **A site built before sign-in is deleted after three days** unless it is claimed, down from seven. Sites made before the change keep their seven days.

## [0.33.3] - 2026-12-31

### Fixed

- **Codex and the ChatGPT desktop app lost every tool for someone who had signed in before.** Before using a saved sign-in they send `GET /mcp` with no token, to learn how sign-in works. Since sites before sign-in went on, that answered with a stream that never ends, so they gave up after 30 seconds. Someone who had never signed in could wait 5 seconds longer. Without a token it now answers 405 at once.

## [0.33.2] - 2026-12-31

### Fixed

- **A lost sign-in asks for sign-in again.** With no sign-in and no `site_key`, a tool about a site asked for the key, which someone with an account doesn't have. It now starts sign-in, and still says how to reach a site built before signing in.

## [0.33.1] - 2026-12-31

### Added

- **Plugins:** the `pepita-setup` skill can build a first draft site for someone without a pepita account. Before, it started with a tool that asks for sign-in.

### Changed

- **OpenAI plugin:** sign-in is declared as `mixed`, so the tools that work without an account can be used before signing in. The listing text and review test cases cover it.

- **Sites before sign-in are on** (`ANONYMOUS_SITES = "on"` in `wrangler.toml`). A request to `/mcp` with no token now reaches the tools that work without an account, instead of the sign-in 401. A tool that needs an account still asks for sign-in.

## [0.33.0] - 2026-12-30

### Added

- **Sites before sign-in**, behind a switch that is off (`ANONYMOUS_SITES` in `wrangler.toml`). Someone without a pepita account can have one site built: `create_site` works without signing in and answers with a `site_key` and a claim link. The site is a temporary draft until it is claimed. It is not on its pepita.page address, its forms take no submissions, and it is deleted after seven days. The file, preview, undo, content-collection, naming and guide tools work on it with its `site_key`, and every answer ends with the claim link and the day it is deleted. Every other tool asks for sign-in.
- **`claim_site`**: once signed in, move a site built before sign-in into your account, with its history and preview links.
- **Who can call each tool:** every tool declares `securitySchemes`, at the top level and in `_meta`. A tool that needs an account, called without one, asks for sign-in the way the client understands: an HTTP 401 with `WWW-Authenticate` for most clients, and for ChatGPT a result carrying `_meta["mcp/www_authenticate"]`.

### Changed

- The server calls pepita's API at `/api/v1/…`.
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
