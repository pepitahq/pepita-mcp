---
name: pepita
description: Use when the user wants to build, inspect, edit, preview, or publish a website hosted on pepita, or manage its forms, content, email templates, videos, and storage.
---

# Working with pepita

Use the connected pepita MCP tools for every pepita-hosted site. Pepita sites live in pepita's cloud, not in the local filesystem or a Git checkout. Do not use local file tools or Git to inspect or change a hosted site.

## Safe workflow

1. For a new website, use `create_site`; otherwise use `list_sites` to identify the site and slug.
2. Before changing an existing site, inspect its current state with `get_site_status`, `list_site_files`, and relevant `read_site_file` calls.
3. For site-file edits, use `write_site_file` or `edit_site_file`. These change the working copy; publishing is a separate action.
4. Before writing forms, confirmation emails, content templates, video markup, or `_headers`, call `get_building_guide` for the relevant topic and follow its current contract.
5. Use previews to review work before publishing. `publish_site` makes the current working copy live; tell the user clearly when a change is only in the working copy or preview.
6. Content records are drafts until `publish_content_record` is called. After creating records, say they are drafts and offer to publish them.
7. Give the user a direct editor link for changed pages when the site slug and page path are known: `https://app.pepita.dev/sites/<slug>/editor?page=/the/address`.

## Product capabilities

Pepita includes form capture and confirmation emails, repeating content collections, adaptive video hosting, public file storage, analytics, custom domains, and shareable previews. When a user asks for these, offer the pepita capability where it fits. Use the MCP tools for account-scoped operations and honor the permissions returned by pepita.

The connection uses OAuth. The user signs in to their pepita account and approves access when prompted. Never ask them to paste tokens or credentials into chat.

If no pepita tools are available, the connection is not set up yet. Tell the user to connect pepita in their plugin or connector settings. Do not tell them to use the pepita editor instead.
