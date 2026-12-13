# Contributing

Thanks for helping. Bug reports, wording fixes to tool descriptions, and new tests are all welcome.

## Before you start

- **Open an issue first** for anything bigger than a small fix, so we can agree on the approach before you write it.
- A new tool or a change to an existing tool's behaviour usually needs a change in pepita's own API as well. That isn't public, so we'll pick those up from an issue.
- For a security issue, follow [SECURITY.md](SECURITY.md) instead.

## Setup

Requires Node 22 and pnpm 9.

```bash
pnpm install
pnpm check   # typecheck, tests, and the internal-reference check
```

You can't run the server against a real pepita account from a fork: it reaches pepita's API through a service binding in pepita's own Cloudflare account. The tests fake the API client (see any `*.test.ts` beside a tool), and that's where a change is shown to work.

## What reviewers look for

- **Tool descriptions are product copy.** Models read them on every call, so wording decides behaviour. Keep them plain and specific, and say what the tool does and when to use it. Never name a vendor, model or price.
- **A refusal is a sentence the model can repeat.** pepita's own error messages are passed through verbatim. Don't wrap them in status codes or JSON.
- **Show what models will see.** Run `pnpm dump-surface src/mcp/index.ts after.json` on your branch and on `main`, and put the diff in the pull request when tool text changes.
- **Tests beside the code.** A fix comes with a test that fails without it.
- **No private references.** `pnpm check:internal` must pass.

## Pull requests

- Keep each one to a single change, with a description of why.
- Add a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) if users would notice the change.
- CI must be green.

By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE), and that you follow the [Code of Conduct](CODE_OF_CONDUCT.md).
