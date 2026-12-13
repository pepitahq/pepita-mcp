# Security policy

This server handles sign-in for pepita accounts and acts on people's websites, so we take reports seriously and answer them quickly.

## Reporting a vulnerability

Please **don't open a public issue.** Report it privately instead:

- **Preferred:** GitHub's [private vulnerability reporting](https://github.com/pepitahq/pepita-mcp/security/advisories/new) (Security tab → Report a vulnerability).
- **Or email** security@pepita.dev.

Include what you found, how to reproduce it, and what an attacker could do with it. If it involves a pepita account, use one you own. Never use someone else's data.

## What to expect

- We acknowledge your report within 3 working days.
- We tell you what we're doing about it within 10 working days.
- We credit you in the advisory once it's fixed, unless you'd rather stay anonymous.

## Scope

**In scope:** this repository and the hosted server at `mcp.pepita.dev`. That covers the OAuth flow, consent, token handling and every tool.

**Report to pepita directly** (security@pepita.dev): pepita's app at `app.pepita.dev` and sites on `*.pepita.page`.

**Out of scope:** denial of service, volumetric testing, social engineering, and findings in third-party dependencies that this server doesn't expose.

## Supported versions

Only the deployed version, the latest release on `main`, is supported. The server is hosted, so a fix reaches every user when it deploys.
