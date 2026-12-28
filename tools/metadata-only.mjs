// Account recipes and setup instructions are consumed by the host. Avoid
// overwriting existing version tags when no image inputs have changed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const base = process.argv[2];
if (!/^[0-9a-f]{40}$/.test(base) || /^0+$/.test(base)) process.exit(1);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const changed = git('diff', '--no-renames', '--name-only', '-z', base, '--').split('\0').filter(Boolean);
const declarations = changed.filter(path => /^agents\/[\w-]+\.json$/.test(path));
const hostFiles = new Set(['README.md', 'dist/index.json', 'schema/agent.schema.json',
  'tools/registry.test.mjs', 'tools/metadata-only.mjs', '.github/workflows/registry.yml']);
if (!declarations.length || changed.some(path => !hostFiles.has(path) && !declarations.includes(path))) process.exit(1);

function imageInputs(raw) {
  const agent = JSON.parse(raw);
  delete agent.ui;
  if (agent.auth) delete agent.auth.account;
  return agent;
}
for (const file of declarations) {
  if (!isDeepStrictEqual(imageInputs(git('show', `${base}:${file}`)), imageInputs(readFileSync(file, 'utf8')))) process.exit(1);
}
console.log('Only host account metadata changed. Keeping existing images.');
