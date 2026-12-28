import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadAgents, buildArgs } from './lib.mjs';
import { validateDeclaration } from './schema.mjs';

const agents = loadAgents();
const byId = id => agents.find(a => a.id === id);
const index = JSON.parse(fs.readFileSync(new URL('../dist/index.json',import.meta.url)));

test('v1 consumers retain profile identities and receive only public metadata', () => {
  assert.equal(index.schemaVersion,1);
  assert.deepEqual(index.agents.map(a=>a.id), agents.filter(a=>a.lifecycle!=='withdrawn').map(a=>a.id));
  assert.equal(byId('kimi').profileId,'kimi-code');
  assert.equal(byId('kimi-code-v2').profileId,'kimi-code-v2');
  assert.equal(byId('kiro-acp').profileId,'kiro');
  for (const row of index.agents) {
    assert.deepEqual(row.ui, byId(row.id).ui);
    assert.deepEqual(row.auth.account, byId(row.id).auth?.account);
    assert.deepEqual(Object.keys(row.dist),['kind']);
    assert.ok(!agents.some(a => a.id !== row.id && a.profileId === row.id));
  }
});

test('reject executable props, markup, invalid field bindings and unsupported actions', () => {
  for (const mutate of [
    a=>a.auth.account.login='bash -c anything', a=>a.auth.account.credential='../auth.json',
    a=>a.auth.account.history=['/workspace'], a=>a.auth.account.token='secret',
    a=>a.ui.script='x', a=>a.ui.status.ready='<b>ok</b>', a=>a.ui.flows[0].url='https://example.invalid',
    a=>a.ui.flows[0].action='run', a=>a.ui.flows[0].steps=[], a=>a.ui.flows[0].fields=['api_key'],
    a=>a.ui.flows.push(a.ui.flows[1]), a=>a.ui.flows[1].fields=['oauth_token'],
    a=>a.ui.primary='unsupported', a=>a.integration.zakuraRoute=false, a=>a.dist.version=a.version,
    a=>a.dist.package='codex@latest', a=>a.storage.artifacts[0].runtime=null,
  ]) {
    const copy = structuredClone(byId('codex-acp'));
    mutate(copy);
    assert.ok(validateDeclaration(copy).length, String(mutate));
  }
});

test('no UI values enter build args, CLI entry points and companion packages survive', () => {
  for (const agent of agents) {
    const {ui,...rest}=agent;
    assert.deepEqual(buildArgs(rest),buildArgs(agent));
    assert.deepEqual(validateDeclaration(agent), []);
  }
  assert.deepEqual(byId('antigravity-acp').dist.args,['acp','--process-per-session']);
  assert.equal(byId('fast-agent').dist.cmd,'fast-agent-acp');
  assert.match(byId('fast-agent').dist.package,/^fast-agent-mcp==/);
  assert.equal(byId('pi-acp').integration.modelPrefix,'zakura/');
  assert.ok(byId('pi-acp').dist.extraPackages.some(pkg=>pkg.startsWith('@earendil-works/pi-coding-agent@')));
  assert.ok(byId('codex-acp').dist.extraPackages.some(pkg=>pkg.startsWith('@openai/codex@')));
  assert.ok(byId('hermes-acp').integration.runtimeFiles['config.yaml'].includes('${api_key}'));
});

test('device and token panels are gated by the host, terminal login remains available', () => {
  assert.deepEqual(agents.filter(a=>a.ui.flows.some(f=>f.action==='device')).map(a=>a.id),['codex-acp']);
  assert.deepEqual(agents.filter(a=>a.ui.flows.some(f=>f.action==='token')).map(a=>a.id),['claude-acp']);
  for (const a of index.agents) {
    assert.ok(a.ui.flows.some(f=>f.action==='terminal'));
    assert.equal(a.ui.flows.some(f=>f.action==='route'), a.integration?.zakuraRoute===true);
  }
});
