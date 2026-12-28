import fs from 'node:fs';

const schema = JSON.parse(fs.readFileSync(new URL('../schema/agent.schema.json', import.meta.url)));
// This repository uses a small JSON Schema vocabulary. Fail closed if a new
// keyword is added without implementation. The schema is local, never fetched.
const keywords = new Set(['$schema','$id','title','description','type','default','enum','pattern',
  'minLength','maxLength','minItems','maxItems','uniqueItems','items','properties','required','additionalProperties']);
function checkKeywords(rule) {
  for (const key of Object.keys(rule)) if (!keywords.has(key)) throw Error(`Unknown schema keyword ${key}`);
  for (const child of Object.values(rule.properties ?? {})) checkKeywords(child);
  if (rule.items) checkKeywords(rule.items);
  if (typeof rule.additionalProperties === 'object') checkKeywords(rule.additionalProperties);
}
checkKeywords(schema);

function visit(value, rule, at, errors) {
  const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  if (rule.type && type !== rule.type) return errors.push(`${at}: expected ${rule.type}`);
  if (rule.enum && !rule.enum.includes(value)) errors.push(`${at}: invalid choice`);
  if (type === 'object') {
    for (const k of rule.required ?? []) if (!Object.hasOwn(value,k)) errors.push(`${at}.${k}: required`);
    for (const [k,v] of Object.entries(value)) {
      const child = Object.hasOwn(rule.properties ?? {},k) ? rule.properties[k] : rule.additionalProperties;
      if (child === false) errors.push(`${at}.${k}: unknown field`);
      else if (child) visit(v,child,`${at}.${k}`,errors);
    }
  } else if (type === 'array') {
    if (value.length < rule.minItems || value.length > rule.maxItems) errors.push(`${at}: invalid length`);
    if (rule.uniqueItems && new Set(value).size !== value.length) errors.push(`${at}: duplicate item`);
    if (rule.items) value.forEach((v,i) => visit(v,rule.items,`${at}[${i}]`,errors));
  } else if (type === 'string') {
    const length = [...value].length;
    if (length < rule.minLength || length > rule.maxLength) errors.push(`${at}: invalid length`);
    if (rule.pattern && !new RegExp(rule.pattern,'u').test(value)) errors.push(`${at}: invalid format`);
  }
}

export function validateDeclaration(a) {
  const errors = [];
  visit(a,schema,'agent',errors);
  if (errors.length) return errors;
  if (!a.ui) return ['missing ui'];
  const modes = new Set(a.auth?.modes ?? ['self']);
  if (a.integration?.zakuraRoute) modes.add('route');
  const actions = { self:['terminal'], oauth:['terminal','device','token'], api_key:['key'], route:['route'] };
  if (a.lifecycle === 'withdrawn') actions.self = ['unavailable'];
  for (const flow of a.ui.flows) {
    if (!modes.delete(flow.mode) || !actions[flow.mode].includes(flow.action)) errors.push(`unsupported or duplicate flow ${flow.mode}`);
    if (flow.action === 'device' && a.profileId !== 'codex') errors.push('unsupported device panel');
    if (flow.action === 'token' && a.profileId !== 'claude-code') errors.push('unsupported token panel');
    const fields = flow.fields;
    if (flow.action === 'key' ? !fields.includes('api_key') || fields.includes('oauth_token') || !a.auth?.apiKeyEnv?.length
      : flow.action === 'token' ? fields.length !== 1 || fields[0] !== 'oauth_token' : fields.length) errors.push(`invalid fields for ${flow.action}`);
  }
  if (modes.size || !a.ui.flows.some(x => x.mode === a.ui.primary)) errors.push('missing setup flow or primary');
  if (a.dist.kind !== 'binary' && !a.dist.package?.endsWith((a.dist.kind === 'npx' ? '@' : '==') + a.version)) errors.push('unmatched package pin');
  return errors;
}
