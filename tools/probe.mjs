#!/usr/bin/env node
// Local-only audit. Build contexts contain only the project's Dockerfiles.
// Each run gets an anonymous HOME volume, no network and no host mounts.
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import './validate.mjs';
import { ROOT, buildArgs, loadAgents } from './lib.mjs';

const dir = path.resolve(process.argv[2]);
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const ids = process.argv.slice(3);
const all = loadAgents().filter(a => a.lifecycle !== 'withdrawn');
const queue = ids.length ? ids.map(id => {
  const a = all.find(item => item.id === id);
  if (!a) throw Error(`Unknown agent ${id}`);
  return a;
}) : all;
const runId = randomUUID();
const results = [];
const platform = ['--platform', 'linux/amd64'];
const base = `acp-probe-base:${runId}`;
function build(name, args) {
  const log = fs.openSync(path.join(dir, `${name}.log`), 'w', 0o600);
  const p = spawn('docker', ['build', ...platform, '--progress=plain', ...args], {
    cwd: ROOT, stdio: ['ignore', log, log], timeout: 420000,
  });
  fs.closeSync(log);
  return new Promise(resolve => {
    p.on('error', () => resolve(false));
    p.on('close', code => resolve(code === 0));
  });
}
async function probe(image, row, loginPattern) {
  const name = `acp-test-${randomUUID()}`;
  const p = spawn('docker', ['run', ...platform, '--pull=never', '--rm', '-i', '--name', name,
    '--network=none', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=256',
    '--memory=2g', '-e', 'HOME=/home/acp', '-e', 'NO_BROWSER=1', image]);
  let stderr = '';
  p.stderr.on('data', b => { stderr = (stderr + b).slice(-4096); });
  p.stdin.on('error', () => {});
  const lines = createInterface({ input: p.stdout });
  let pending;
  lines.on('line', line => {
    try {
      const msg = JSON.parse(line);
      if (msg.jsonrpc !== '2.0') return;
      if (msg.method && msg.id != null) {
        p.stdin.write(JSON.stringify({ jsonrpc:'2.0', id:msg.id, error:{code:-32601,message:'Unavailable in audit'} })+'\n');
      } else if (pending && msg.id === pending.id) pending.resolve(msg);
    } catch { /* Ignore non-protocol output, never save raw process text. */ }
  });
  p.on('close', () => pending?.resolve({ failure:'exit' }));
  function rpc(id, method, params) {
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve({ failure:'timeout' }), 30000);
      pending = { id, resolve: msg => { clearTimeout(timer); resolve(msg); } };
      p.stdin.write(JSON.stringify({ jsonrpc:'2.0', id, method, params })+'\n');
    });
  }
  try {
    const init = await rpc(1, 'initialize', { protocolVersion:1, clientCapabilities:{}, clientInfo:{name:'local-audit',version:'1'} });
    const gated = loginPattern && new RegExp(loginPattern,'i').test(stderr+' '+(init.error?.message ?? ''));
    row.start = init.failure ? gated ? 'login required' : init.failure : 'ok';
    row.initialize = init.result?.protocolVersion === 1 ? 'v1' : gated ? 'login required' : init.error?.code ?? init.failure ?? 'invalid';
    if (row.initialize !== 'v1') return;
    row.methods = (init.result.authMethods ?? []).map(m => m.id).filter(s => typeof s === 'string' && /^[\w.-]{1,60}$/.test(s));
    const session = await rpc(2, 'session/new', { cwd:'/workspace', mcpServers:[] });
    row.session = session.result?.sessionId ? 'created' : session.error?.code ?? session.failure ?? 'invalid';
    if (session.error) {
      const retry = await rpc(3, 'session/new', { cwd:'/workspace', mcpServers:[] });
      row.retry = retry.result?.sessionId ? 'created' : retry.error?.code ?? retry.failure ?? 'invalid';
    }
  } finally {
    p.stdin.end();
    spawnSync('docker', ['rm','-fv', name], { stdio:'ignore', timeout:10000 });
    lines.close();
  }
}
if (!await build('base', ['-t', base, 'images/base'])) throw Error('See base.log');
async function worker() {
  while (queue.length) {
    const a = queue.shift();
    const row = { id:a.id, version:a.version, install:'failed' };
    const image = `acp-probe-${a.id}:${runId}`;
    const args = Object.entries({ ACP_BASE:base, ...buildArgs(a) }).flatMap(([k,v]) => ['--build-arg', `${k}=${v}`]);
    if (await build(a.id, ['-t', image, ...args, 'images/adapter'])) {
      row.install = 'ok';
      row.image = image;
      await probe(image, row, a.smoke?.loginRequiredPattern);
    }
    fs.writeFileSync(path.join(dir, `${a.id}.json`), JSON.stringify(row)+'\n');
    results.push(row);
    console.log(row.id, row.install, row.initialize, row.session);
  }
}
await Promise.all(Array.from({length:4}, worker));
if (results.some(r => r.install !== 'ok' || r.initialize !== 'v1' || r.session !== 'created')) {
  console.error('Incomplete probes. Review each session and authentication result separately.');
  process.exitCode = 1;
}
