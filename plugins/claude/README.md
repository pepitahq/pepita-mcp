# Pepita

Build, edit, preview and publish websites hosted on [pepita](https://pepita.dev), straight from the conversation. The same connection manages what pepita runs for a site: forms and their confirmation emails, content collections such as a blog or a menu, videos, file storage and preview links.

## Install

In Claude Code:

```
/plugin install pepita --marketplace pepitahq/pepita-mcp
```

You can ask for a first draft site right away, without an account. It is deleted after three days unless you claim it. To publish it, or to work on your own sites, run `/mcp`, choose pepita and sign in.

## Try it

- "Build me a one-page website for my business on pepita."
- "Add a contact form to my pepita site."
- "Show me a preview of my site before I publish it."

## What it contains

- **A connection to pepita's hosted MCP server**, `https://mcp.pepita.dev/mcp`. You sign in through your browser with OAuth, and the plugin holds no credentials.
- **Two skills**: `pepita`, which tells the model how to work on a pepita site safely, and `pepita-setup`, for a first site.

The plugin runs no code on your computer: it has no hooks, scripts or local server.

## What it sends

The tool calls the model makes, with the page text, files and settings they carry, go to pepita. Signed in, it reaches only the sites your pepita account can reach. Before that, it reaches only the draft it made for you. Edits to a site's pages stay in its working copy until you publish. See the [privacy policy](https://pepita.dev/privacy/) and [terms](https://pepita.dev/terms/).

## Help

- [Documentation](https://pepita.dev/developers/)
- [Support](https://pepita.dev/support/)
- [Source code](https://github.com/pepitahq/pepita-mcp)
