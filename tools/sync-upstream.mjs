#!/usr/bin/env node
// --check reports actionable drift. --write updates only reviewed distribution types.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AGENTS_DIR, loadAgents } from './lib.mjs';

const url = process.env.ACP_REGISTRY_URL ?? 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json';
const write = process.argv.includes('--write');
const res = await fetch(url);
if (!res.ok) throw Error(`Registry HTTP ${res.status}`);
const data = await res.json();
const entries = new Map((data.agents ?? data.servers).map(a => [a.id, a]));
if (!entries.size) throw Error('Empty upstream registry');
const ids = new Map([['kiro-acp','kiro'], ['kimi-code-v2','kimi-code']]);
// These have a separate release channel, an upstream quarantine or a known
// prerelease tag. Never overwrite them with a blind CDN version substitution.
const manual = new Set(['claude-acp','fx-acp','hermes-acp','dsh','fast-agent','minion-code','vtcode','deepagents','grok-build','kilo','mistral-vibe']);
let drift = 0;
for (const a of loadAgents()) {
  const key = ids.get(a.id) ?? a.id;
  const up = entries.get(key);
  entries.delete(key);
  if (a.lifecycle === 'withdrawn' || manual.has(a.id)) {
    console.log(`review ${a.id}: local ${a.version}, CDN ${up?.version ?? '—'}`);
    continue;
  }
  const d = a.dist;
  const candidate = up?.distribution?.[d.kind];
  const next = d.kind === 'binary' ? candidate?.['linux-x86_64'] : candidate;
  if (!next || !up.version || (d.kind === 'binary' ? !next.archive || !next.cmd : !next.package)) {
    console.error(`! ${a.id}: missing or changed distribution, review manually`);
    drift++;
    continue;
  }
  const proposed = {kind:d.kind, ...next};
  for (const k of ['constraints','extraPackages']) if (d[k]) proposed[k] = d[k];
  if (d.kind === 'binary' && next.archive === d.archive && !next.sha256) proposed.sha256 = d.sha256;
  if (a.version === up.version && isDeepStrictEqual(d, proposed)) continue;
  drift++;
  console.log(`~ ${a.id}: ${a.version} -> ${up.version} (distribution changed)`);
  if (!write) continue;
  if (d.kind === 'binary') {
    if (next.archive === d.archive && a.version !== up.version) throw Error(`${a.id}: unchanged archive for new version`);
    if (new URL(next.archive).protocol !== 'https:') throw Error('Expected HTTPS');
    const asset = await fetch(next.archive);
    if (!asset.ok) throw Error(`${a.id}: HTTP ${asset.status}`);
    const hash = createHash('sha256');
    for await (const chunk of asset.body) hash.update(chunk);
    const sum = hash.digest('hex');
    if (proposed.sha256 && proposed.sha256 !== sum) throw Error(`${a.id}: checksum mismatch`);
    proposed.sha256 = sum;
  } else {
    const suffix = d.kind === 'npx' ? '@' : '==';
    const expected = d.package.slice(0, d.package.lastIndexOf(suffix)) + suffix + up.version;
    if (next.package !== expected) throw Error(`${a.id}: changed or unpinned package, review manually`);
  }
  fs.writeFileSync(path.join(AGENTS_DIR, `${a.id}.json`), JSON.stringify({...a, version:up.version, dist:proposed}, null, 2)+'\n');
}
for (const id of entries.keys()) if (id !== 'opencode-v2') console.log(`+ ${id}: review new entry`);
console.log(`${drift} distribution change(s)`);
if (process.argv.includes('--check') && drift) process.exitCode = 1;
