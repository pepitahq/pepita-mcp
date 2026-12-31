# pepita MCP server

[![CI](https://github.com/pepitahq/pepita-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/pepitahq/pepita-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The official [Model Context Protocol](https://modelcontextprotocol.io) server for [pepita](https://pepita.dev), the website builder. It lets Claude and other MCP clients read, edit, preview and publish your pepita websites, and use what pepita builds in: forms with confirmation emails, content collections, video, file storage and redirects.

It runs as a hosted, remote server. There is nothing to install.

| | |
|---|---|
| **Server URL** | `https://mcp.pepita.dev/mcp` |
| **Transport** | Streamable HTTP |
| **Auth** | OAuth 2.1 with dynamic client registration and PKCE |
| **Scopes** | `sites:read`, `sites:write` |
| **Registry name** | `dev.pepita.mcp/mcp` |

## Connect

You can have one draft site built [before signing in](#before-signing-in). For everything else you need a pepita account, and sign-in happens in your browser.

**claude.ai and Claude Desktop:** Settings → Connectors → Add custom connector, then enter `https://mcp.pepita.dev/mcp`.

**Claude Code:**

```bash
claude mcp add --transport http pepita https://mcp.pepita.dev/mcp
```

Or install the [plugin](plugins/claude/), which adds the same server and a skill for working with pepita sites:

```
/plugin install pepita --marketplace pepitahq/pepita-mcp
```

**Any other client** that supports remote MCP servers over Streamable HTTP with OAuth: point it at `https://mcp.pepita.dev/mcp`. The client discovers the authorization server from `/.well-known/oauth-authorization-server` and registers itself.

To disconnect a client, remove its token under **Settings → Connected devices** in pepita, or remove the connector in the client.

## What it can do

Three things to try:

> **"Build a one-page website for my bakery on pepita, with our opening hours and a map link."**
> Creates the site, writes its pages and tells you it isn't live yet. Ask for a preview link or say "publish it".

> **"Add a contact form to my pepita site and send people a confirmation email."**
> Reads your page, adds the form in its style, and writes the email. Submissions are collected by pepita, and you can ask for them later.

> **"Make a preview link of my site with a new pricing page, but don't publish it."**
> Adds the page to your working copy and returns a link you can share. Your live site stays as it is.

![The upload panel that create_upload_link shows inside the chat, asking for a price list and a logo](.github/assets/upload-panel.png)

*When a site needs a file from you, a client that supports MCP Apps shows this panel in the chat.*

Each tool is scoped to the sites your account can reach, and your role in a workspace decides which changes you may make. Nothing goes live until something is published: file writes change your working copy, content items are created as drafts, and `publish_site` / `publish_content_record` make them live. Preview links show work in progress without publishing it.

Before writing forms, confirmation emails, content templates, video markup, `_headers` or `_redirects`, the model calls `get_building_guide`. That returns pepita's exact contract for the topic, so the site uses the platform's features instead of reinventing them.

### Tools

Tools marked *read-only* change nothing. Tools marked *destructive* overwrite or delete something.

<!-- tools:start -->
| Tool | Title | |
|---|---|---|
| `list_sites` | List sites | read-only |
| `create_site` | Create site | |
| `claim_site` | Claim site | |
| `get_site_status` | Get site status | read-only |
| `list_site_files` | List files | read-only |
| `read_site_file` | Read file | read-only |
| `write_site_file` | Write file | destructive |
| `edit_site_file` | Edit file | destructive |
| `delete_site_file` | Delete a site file | destructive |
| `read_served_page` | Read a page as served | read-only |
| `publish_site` | Publish to live | destructive |
| `create_preview` | Create preview link | |
| `list_previews` | List previews | read-only |
| `update_preview` | Update preview link | destructive |
| `delete_preview` | Delete preview link | destructive |
| `list_undo_history` | List undo history | read-only |
| `undo_step` | Undo a step | |
| `redo_step` | Redo a step | |
| `get_building_guide` | How to build on pepita | read-only |
| `create_form` | Create form | |
| `get_form_records_count` | Count form submissions | read-only |
| `list_form_records` | Read form submissions | read-only |
| `get_form_export_url` | Download form submissions | read-only |
| `list_email_templates` | List email templates | read-only |
| `read_email_template` | Read email template | read-only |
| `write_email_template` | Write email template | destructive |
| `save_email_template` | Save email template | destructive |
| `delete_email_template` | Delete email template | destructive |
| `list_email_template_images` | List email template images | read-only |
| `delete_email_template_image` | Delete email template image | destructive |
| `create_collection` | Create collection | |
| `list_content_templates` | List content collections | read-only |
| `read_content_template` | Read content template | read-only |
| `write_content_template` | Write content template | destructive |
| `save_content_template` | Save content template | destructive |
| `delete_content_template` | Delete content template | destructive |
| `read_content_file` | Read a collection file | read-only |
| `write_content_file` | Write a collection file | destructive |
| `list_content_records` | List content items | read-only |
| `add_content_records` | Add content items | |
| `update_content_record` | Update content item | destructive |
| `publish_content_record` | Publish content item | |
| `unpublish_content_record` | Unpublish content item | |
| `delete_content_record` | Delete content item | destructive |
| `add_content_image` | Add a picture from a URL | |
| `get_content_image_upload_url` | Get a picture upload link | |
| `list_videos` | List videos | read-only |
| `get_video_original_url` | Get video original URL | read-only |
| `rename_video` | Rename video | |
| `delete_video` | Delete video | destructive |
| `list_storage_files` | List Storage files | read-only |
| `create_upload_link` | Create upload link | |
| `delete_storage_file` | Delete Storage file | destructive |
| `set_name` | Set name | |
<!-- tools:end -->

The server also offers one [MCP Apps](https://modelcontextprotocol.io/docs/extensions/apps) resource, `ui://pepita/upload`. It's a drop zone that `create_upload_link` points to, so a client that can show embedded UI lets people drop files without leaving the chat.

The full tool reference, with examples, is at [pepita.dev/developers](https://pepita.dev/developers/).

### Before signing in

Someone without a pepita account can have one site built. `create_site` answers with a `site_key` that holds the site, and a claim link. The model passes the key on every call about the site, and every answer ends with the claim link and the day the site is deleted. Until it's claimed, the site is a temporary draft: it isn't on its pepita.page address, its preview link carries a bar saying so, its forms take no submissions, and it's deleted after three days.

The tools marked `noauth` in their `securitySchemes` work this way. Every other tool asks for sign-in. Once signed in, the person opens the claim link or the model calls `claim_site`, and the site moves into their account with its history.

## Troubleshooting

| What you see | What to do |
|---|---|
| The client says pepita needs authentication | Sign in again. In Claude Code, run `/mcp` and choose pepita. |
| `invalid state` or `exchange failed` in the browser | The sign-in went stale or was already used. Start it again from the client. |
| A site is missing from the list | Check which pepita account you signed in with, and that it's a member of the site's workspace. |
| A change isn't on the live site | It's in the working copy, or the content item is a draft. Ask to publish it. |
| A tool is reported as unknown | The client holds an old tool list. Reconnect pepita in the client. |

For anything else, see [pepita support](https://pepita.dev/support/), or [open an issue](https://github.com/pepitahq/pepita-mcp/issues) for a problem with this server.

## Your data

The server holds no site content. Every tool call is forwarded to pepita's API with a token tied to your account, and pepita applies the same permissions as in its editor. The server stores only the OAuth grant (an encrypted token record), so it can recognise your client on the next call.

The server's logs record:

- which tool was called and on which site
- the method and path of an API call that failed
- for a request that arrives without a token: its user agent, network (ASN) and country

They never record file contents, form submissions or IP addresses. See pepita's [privacy policy](https://pepita.dev/privacy/) and [terms](https://pepita.dev/terms/).

## How it works

```
MCP client ──OAuth 2.1──▶ mcp.pepita.dev ──service binding──▶ pepita app API
                           (this repo)                         (app.pepita.dev)
```

- **`src/index.ts`**: the worker entry. [`@cloudflare/workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider) is the OAuth authorization and resource server: discovery, client registration, tokens, PKCE and revocation.
- **`src/worker/auth-handler.ts`**: sign-in and consent. pepita's session lives on `app.pepita.dev`, so `/authorize` hands the person to the app, which signs them in and shows the consent page. The app then returns a one-time code, which `/callback` exchanges server-to-server for a pepita token. Before the hand-off the worker signs the client's registered name and redirect URI together with the OAuth `state` (`src/platform/consent.ts`). Because of that, the consent page names a client by where its token goes, not by a name anyone could register.
- **`src/worker/front-door.ts`**: which handler a request goes to. While `ANONYMOUS_SITES` is `"on"`, a request to `/mcp` with no `Authorization` header goes to the anonymous handler, for a site built before sign-in. Everything else, a wrong token included, goes to the OAuth provider.
- **`src/worker/stateless-mcp.ts`**: the `/mcp` endpoint. It's stateless: every request carries its grant, so no session is kept and a deploy reaches every client on its next request.
- **`src/mcp/`**: the tools (`tools/`), the server instructions (`tools.ts`) and the upload UI (`apps/`).
- **`src/api/`**: the HTTP client for pepita's API, which every tool goes through.
- **`src/platform/`**: the few rules the tools state up front (name rule, size limits, `_redirects` parsing). pepita's server enforces its own copy and is authoritative.

The building guide's text is served by pepita (`GET /api/v1/mcp/guide/:topic`), where it shares its contracts with pepita's in-editor AI.

## Development

Requires Node 22 and pnpm 9.

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm check:internal   # this repo is public: no private references
pnpm check            # all three
```

Two checks also read lists that maintainers keep out of the repository, so that the checks don't publish what they guard: `PRIVATE_TERMS` (names `check:internal` refuses) and `HIDDEN_VENDORS` (vendors the model-facing text must not name). CI sets both. Without them, only the generic checks run.

`pnpm dump-surface src/mcp/index.ts out.json` writes the server's instructions, tools and resources to a JSON file. Diff two of these to see what a change does to what models read.

The worker reaches pepita's API through a Cloudflare service binding that exists only in pepita's account, so you can't run it against a real account from a fork. The tests fake the API client, and that's where changes are checked.

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

### Deploying (maintainers)

```bash
pnpm run deploy
```

The worker is `pepita-mcp`. Its route, `mcp.pepita.dev/*`, is configured in the Cloudflare dashboard rather than in `wrangler.toml`, on purpose. It needs two secrets, set with `wrangler secret put`: `INTERNAL_API_SECRET` and `STATUS_PROBE_SECRET`. Both must equal the values pepita's app holds.

A change that needs a new app endpoint ships the app first. The app keeps every endpoint the deployed server calls working, so the two never have to deploy at the same moment.

### Releasing

The version lives in `package.json`, `server.json` `SERVER_VERSION` (`src/mcp/version.ts`) and the manifests in [`plugins/`](plugins/), and tests keep them equal. Record the release in [CHANGELOG.md](CHANGELOG.md).

Deploying is what reaches users, because the tool list is served at runtime. Publishing `server.json` to the [MCP Registry](https://registry.modelcontextprotocol.io) only updates the listing. Maintainers publish with `mcp-publisher`, authenticated by the `mcp.pepita.dev` DNS key.

## Security

Please report vulnerabilities privately. See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © HEM Industries ApS
