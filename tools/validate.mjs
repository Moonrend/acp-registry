#!/usr/bin/env node
// Validates every declaration against schema/agent.schema.json and against the
// extra rules a schema cannot express (checksum required for binaries, unique
// profileIds, and so on). CI runs this on every push.
import path from 'node:path';
import { loadAgents } from './lib.mjs';
import { validateDeclaration } from './schema.mjs';

const errors = [];
const fail = (id, msg) => errors.push(`${id}: ${msg}`);
const agents = loadAgents();
const seenProfiles = new Map();

for (const a of agents) {
  const problems = validateDeclaration(a);
  for (const problem of problems) fail(a.id,problem);
  if (problems.length) continue;

  const d = a.dist ?? {};
  if (d.kind === "npx" || d.kind === "uvx") {
    if (!d.package) fail(a.id, `dist.kind=${d.kind} requires dist.package`);
  }
  if (d.kind === "binary") {
    if (!d.archive) fail(a.id, "dist.kind=binary requires dist.archive");
    // A binary pulled over the network without a checksum is an unpinned
    // dependency; refuse to build one.
    if (!d.sha256) fail(a.id, "dist.kind=binary requires dist.sha256");
    else if (!/^[a-f0-9]{64}$/.test(d.sha256)) fail(a.id, "dist.sha256 must be 64 hex chars");
    if (!d.cmd) fail(a.id, "dist.kind=binary requires dist.cmd");
  }

  const s = a.storage ?? {};
  if (s.mode === "files") {
    if (!Array.isArray(s.artifacts) || s.artifacts.length === 0) {
      fail(a.id, "storage.mode=files requires a non-empty artifacts list");
    }
  }
  if (s.mode === "none" && s.artifacts?.length) fail(a.id, "stateless adapter cannot persist artifacts");
  if (Array.isArray(s.artifacts)) {
    for (const art of s.artifacts) {
      for (const p of [art.durable, art.runtime]) {
        // Persisted paths are joined onto host directories; a traversal here
        // would let a declaration write outside its own volume.
        if (!p || path.isAbsolute(p) || p.includes("\\") || p.split("/").includes("..")) {
          fail(a.id, `artifact path "${p}" must be relative and free of ".."`);
        }
      }
    }
  }

  const profileId = a.profileId ?? a.id;
  if (seenProfiles.has(profileId)) {
    fail(a.id, `profileId "${profileId}" already used by ${seenProfiles.get(profileId)}`);
  }
  if (agents.some(other => other.id !== a.id && other.id === profileId)) {
    fail(a.id, `profileId "${profileId}" collides with another registry id`);
  }
  seenProfiles.set(profileId, a.id);
}

if (errors.length) {
  console.error(`✗ ${errors.length} problem(s) in ${agents.length} declarations:\n`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`✓ ${agents.length} declarations valid`);
