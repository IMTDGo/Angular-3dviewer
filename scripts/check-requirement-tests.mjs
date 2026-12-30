// Checks that every requirement listed in requirements.json is named in a test title.
//
// An entry is either a number (ids 1 to that number are all implemented) or an object:
//   { "total": 379, "done": ["22-63", 72], "partial": [17] }
// `done` and `partial` take ids and "from-to" ranges. Partial requirements are implemented in
// part; they need a test as well and are counted separately.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const manifest = JSON.parse(readFileSync('requirements.json', 'utf8'));

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === 'dist') return [];
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function expand(list) {
  const ids = [];
  for (const item of list ?? []) {
    const [from, to] = String(item).split('-').map(Number);
    for (let id = from; id <= (to ?? from); id++) ids.push(id);
  }
  return ids;
}

// Only ids written in the title of an `it(...)` or `describe(...)` count.
const TITLE = /\b(?:it|describe)\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
const specs = walk('projects').filter((file) => file.endsWith('.spec.ts'));
const text = specs
  .flatMap((file) => [...readFileSync(file, 'utf8').matchAll(TITLE)].map((match) => match[2]))
  .join('\n');

let failed = false;
for (const [prefix, entry] of Object.entries(manifest)) {
  const total = typeof entry === 'number' ? entry : entry.total;
  const done = typeof entry === 'number' ? expand([`1-${entry}`]) : expand(entry.done);
  const partial = typeof entry === 'number' ? [] : expand(entry.partial);
  const seen = new Set([...text.matchAll(new RegExp(`\\b${prefix}-(\\d+)\\b`, 'g'))].map((m) => Number(m[1])));
  const label = (id) => `${prefix}-${String(id).padStart(2, '0')}`;

  const listed = new Set([...done, ...partial]);
  const missing = [...listed].filter((id) => !seen.has(id)).sort((a, b) => a - b);
  const unlisted = [...seen].filter((id) => !listed.has(id)).sort((a, b) => a - b);
  const invalid = [...listed].filter((id) => id < 1 || id > total);
  const both = done.filter((id) => partial.includes(id));

  console.log(
    `${prefix}: ${done.length}/${total} implemented` +
      (partial.length ? `, ${partial.length} in part` : '') +
      `; ${listed.size - missing.length}/${listed.size} of them have a test`,
  );
  if (missing.length) console.log(`  no test: ${missing.map(label).join(', ')}`);
  if (unlisted.length) console.log(`  tested but not listed: ${unlisted.map(label).join(', ')}`);
  if (invalid.length) console.log(`  out of range: ${invalid.map(label).join(', ')}`);
  if (both.length) console.log(`  listed as done and partial: ${both.map(label).join(', ')}`);
  if (missing.length || unlisted.length || invalid.length || both.length) failed = true;
}
process.exit(failed ? 1 : 0);
