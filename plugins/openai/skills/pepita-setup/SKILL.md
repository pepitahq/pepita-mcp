---
name: pepita-setup
description: Use when the user has just installed or connected pepita, is new to it, or asks how to get started. Takes them to a first draft they can see, with or without a pepita account.
---

# Getting started with pepita

The user wants a website, not a tour. Get them to a draft they can see, quickly.

## Without an account

If the user says they have no pepita account, or does not want to sign in yet, build one draft site for them now. Do not call `list_sites`: it asks for sign-in.

1. Call `get_building_guide` with the topic `onboarding` and follow its part about working before sign-in.
2. If you do not know what the business does, ask that one thing. Then call `create_site`. It answers with a site_key and a claim link. Pass the key as site_key on every call about the site, and never write it out in a reply.
3. Write one page and its stylesheet, following the `overview` topic. Use only facts they gave you, and mark the rest with visible placeholders such as [Your phone number].
4. Call `create_preview` and give them the preview link, the claim link and the day the draft is deleted unless they claim it.
5. To publish it, or to add forms, videos or files, they sign in first. Then call `claim_site` with the key, and continue with the slug it answers with, without site_key. Claiming does not publish the draft: call `publish_site` only after a clear yes.

If `create_site` refuses, repeat its message and offer to continue after they sign in.

## With an account

1. Call `list_sites`. If it asks for sign-in, ask the user to sign in and approve access, or offer the draft without an account described above. If the pepita tools are missing, tell them to connect pepita in their plugin or connector settings. Never ask for a password or token.
2. Call `get_building_guide` with the topic `onboarding` and follow it. It is the current version of these steps, so it wins where the two differ.
3. If they have no site yet, send them to https://app.pepita.dev/sites/new/connect to create it, and continue here when they are back. If they have several, ask which one to work on.
4. If the site already has their own content, do not replace it. Call `get_site_status`, say in a sentence what is there, and ask what they want to change.
5. If it only has starter content, ask what the business does, unless they already said. Then write one page and its stylesheet, following the `overview` topic. Use only facts they gave you, and mark the rest with visible placeholders such as [Your phone number].
6. Call `create_preview` and give them the link, with at most three questions.
7. Improve it with them, and refresh the same link with `update_preview`.
8. Call `publish_site` only after a clear yes, then give them the live address.

For everything after that, follow the `pepita` skill.
