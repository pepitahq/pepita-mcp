---
name: pepita-setup
description: Use when the user has just installed or connected pepita, is new to it, or asks how to get started. Checks the connection and takes them to a first draft they can see.
---

# Getting started with pepita

The user wants a website, not a tour. Get them to a draft they can see, quickly.

1. Call `list_sites`. If the pepita tools are missing or ask for sign-in, tell the user to connect pepita in their plugin or connector settings and approve access. Never ask for a password or token.
2. Call `get_building_guide` with the topic `onboarding` and follow it. It is the current version of these steps, so it wins where the two differ.
3. If they have no site yet, send them to https://app.pepita.dev/sites/new/connect to create it, and continue here when they are back. If they have several, ask which one to work on.
4. If the site already has their own content, do not replace it. Call `get_site_status`, say in a sentence what is there, and ask what they want to change.
5. If it only has starter content, ask what the business does, unless they already said. Then write one page and its stylesheet, following the `overview` topic. Use only facts they gave you, and mark the rest with visible placeholders such as [Your phone number].
6. Call `create_preview` and give them the link, with at most three questions.
7. Improve it with them, and refresh the same link with `update_preview`.
8. Call `publish_site` only after a clear yes, then give them the live address.

For everything after that, follow the `pepita` skill.
