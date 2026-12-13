// Fails when the repository names something that belongs to pepita's private
// side: its internal docs and repos, its people and customers, its numbering of
// specs and incidents. This repository is public; that history is not.
//
// The generic patterns are below. The specific names (private repositories,
// components, customers and test accounts) would publish themselves if they
// were listed here, so they come from PRIVATE_TERMS, a `|`-separated pattern
// that maintainers hold and CI reads from a repository secret. Without it,
// only the generic patterns run.
//
// Usage: node scripts/check-internal.mjs [files...]   (default: the whole repo)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;

const MARKERS = [
  [/\bdocs\/[a-z]+\/[\w-]+\.md\b/, 'a private docs path'],
  [/\bAGENTS\.md\b|\bCLAUDE\.md\b/, 'a private instructions file'],
  [/\bgotcha\b/i, 'a private gotcha reference'],
  [/\b(apps|packages)\/[a-z][a-z-]+\//, 'a private monorepo path'],
  [/@pepitahq\/(?!pepita-mcp\b)[a-z-]+/, 'a private package'],
  [/\bthe operator\b|\boperator['’]s\b|\bOPERATOR\b/, 'an operator note'],
  // D1 is Cloudflare's database, not a deliverable.
  [/\bD(?!1\b)\d{1,2}[a-z]?\b/, 'a spec deliverable number'],
  [/\bmigration \d{4}\b/i, 'a private migration number'],
  [/\b\d+\s+(users|customers|accounts|customer sites|live sites)\b/i, 'a usage or customer count'],
  [/\bcustomer sites?\b/i, 'a customer reference'],
  [/[A-Za-z0-9._%+-]+@(?!pepita\.dev\b|example\.(com|org|net)\b|acme\.com\b)[A-Za-z0-9-]+\.[A-Za-z]{2,}/, 'an email address']
];

const PRIVATE_TERMS = process.env.PRIVATE_TERMS?.trim();
if (PRIVATE_TERMS) MARKERS.push([new RegExp(PRIVATE_TERMS, 'i'), 'a private name']);
else console.warn('check-internal: PRIVATE_TERMS is not set; private names were not checked');

const SKIP_DIRS = new Set(['.git', 'node_modules', '.wrangler', 'dist', 'coverage']);
const SKIP_FILES = new Set(['pnpm-lock.yaml', 'scripts/check-internal.mjs']);
const TEXT = /\.(ts|mjs|js|json|toml|md|ya?ml|txt)$|^(LICENSE|CODEOWNERS|\.nvmrc|\.editorconfig|\.gitignore)$/;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return SKIP_DIRS.has(name) ? [] : walk(p);
    return TEXT.test(name) ? [p] : [];
  });
}

const files = (process.argv.length > 2 ? process.argv.slice(2).map((f) => join(process.cwd(), f)) : walk(ROOT))
  .map((p) => relative(ROOT, p))
  .filter((f) => !SKIP_FILES.has(f));

const hits = [];
for (const f of files) {
  readFileSync(join(ROOT, f), 'utf8')
    .split('\n')
    .forEach((line, i) => {
      for (const [re, what] of MARKERS) if (re.test(line)) hits.push(`${f}:${i + 1}: ${what}: ${line.trim().slice(0, 120)}`);
    });
}

if (hits.length) {
  console.error(hits.join('\n'));
  console.error(`\n${hits.length} internal reference(s). This repository is public: say it for an outside reader, or drop it.`);
  process.exit(1);
}
console.log(`check-internal: ${files.length} files clean`);
