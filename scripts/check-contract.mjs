#!/usr/bin/env node
// Two-way inventory check between contracts/openapi.yaml and the server
// routers. It works at the level of route literals (paths, segments and
// library/support resources), not full method semantics: runtime
// conformance tests remain the responsibility of the core owner.
// No dependencies: relies on the layout rules stated at the top of
// openapi.yaml (paths at 2 spaces, methods at 4, x-* at 6).
import {readFileSync, existsSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = f => readFileSync(join(root, f), 'utf8');
const errors = [];
const fail = m => errors.push(m);

// ---- contract
const ops = [];
let path = null, op = null;
const PATH_LINE = /^ {2}"(\/[^"]*)":\s*$/;
const METHOD_LINE = /^ {4}(get|post|put|patch|delete):\s*$/;
const META_LINE = /^ {6}x-(status|source|examples): "(.*)"\s*$/;
for (const line of read('contracts/openapi.yaml').split('\n')) {
  const pathMatch = PATH_LINE.exec(line);
  if (pathMatch) {
    path = pathMatch[1];
    op = null;
  } else if (/^\S/.test(line)) {
    path = null;
    op = null;
  } else {
    const methodMatch = path ? METHOD_LINE.exec(line) : null;
    const metaMatch = op && !methodMatch ? META_LINE.exec(line) : null;
    if (methodMatch) {
      op = {path, method: methodMatch[1].toUpperCase()};
      ops.push(op);
    } else if (metaMatch) {
      op[metaMatch[1]] = metaMatch[2];
    }
  }
}
if (!ops.length) fail('contract: no operations parsed — layout rules broken?');
for (const o of ops) {
  if (!['current', 'proposed', 'deprecated'].includes(o.status)) fail(`contract: ${o.method} ${o.path} has no valid x-status`);
  if (o.status === 'current' && !(o.source && existsSync(join(root, o.source)))) fail(`contract: ${o.method} ${o.path} x-source missing or not found (${o.source})`);
  for (const ex of (o.examples ?? '').split(',').map(s => s.trim()).filter(Boolean)) {
    const f = join('contracts', ex);
    if (!existsSync(join(root, f))) { fail(`contract: example not found ${f}`); continue; }
    try { JSON.parse(read(f)); } catch { fail(`contract: example is not valid JSON ${f}`); }
  }
}
const current = ops.filter(o => o.status === 'current');
const bySource = s => current.filter(o => o.source === s);
const literals = p => p.split('/').filter(x => x && !x.startsWith('{'));
const diff = (a, b) => [...a].filter(x => !b.has(x));

// ---- traveler API (server/index.mjs)
{
  const src = read('server/index.mjs');
  const c = bySource('server/index.mjs');
  const contractPaths = new Set(c.map(o => o.path));
  const contractSegs = new Set(c.flatMap(o => literals(o.path)));
  const pathnames = new Set([...src.matchAll(/pathname===?'([^']+)'/g)].map(m => m[1]));
  const segs = new Set([...src.matchAll(/p\[\d\]===?'([a-z-]+)'/g)].map(m => m[1]));
  for (const p of diff(pathnames, contractPaths)) fail(`index.mjs serves ${p} but the contract has no current path for it`);
  for (const s of diff(segs, contractSegs)) fail(`index.mjs routes segment '${s}' but no current contract path uses it`);
  const serverTokens = new Set([...segs, ...[...pathnames].flatMap(literals)]);
  for (const s of diff(contractSegs, serverTokens)) fail(`contract segment '${s}' (index.mjs) not found in the server router`);
}

// ---- library admin (server/library-http.mjs)
{
  const src = read('server/library-http.mjs');
  const block = name => {
    const m = src.match(new RegExp(`const ${name}=\\{([\\s\\S]*?)\\n \\};`)) ?? src.match(new RegExp(`const ${name}=\\{([^\\n]*)\\};`));
    if (!m) { fail(`library-http.mjs: cannot find '${name}' table`); return new Set(); }
    // top-level keys only: track nesting depth so inner object keys are ignored
    const keys = new Set(); let depth = 0, atStart = true, token = '';
    for (const ch of m[1]) {
      if ('([{'.includes(ch)) { depth++; atStart = false; token = ''; continue; }
      if (')]}'.includes(ch)) { depth--; continue; }
      if (depth !== 0) continue;
      if (ch === ',') { atStart = true; token = ''; continue; }
      if (atStart && /[a-z]/.test(ch)) { token += ch; continue; }
      if (atStart && ch === ':' && token) { keys.add(token); atStart = false; token = ''; continue; }
      if (!/\s/.test(ch)) { atStart = false; token = ''; }
    }
    return keys;
  };
  const server = {
    GET: new Set([...block('lists'), 'me']),
    POST: block('creates'),
    decision: block('decisions'),
    revoke: block('revokes'),
  };
  const c = bySource('server/library-http.mjs');
  const contract = {GET: new Set(), POST: new Set(), decision: new Set(), revoke: new Set()};
  for (const o of c) {
    const m = o.path.match(/^\/library\/([a-z]+)(?:\/\{id\}\/(decision|revoke))?$/);
    if (!m) { fail(`contract: unexpected library path ${o.path}`); continue; }
    contract[m[2] ?? o.method].add(m[1]);
  }
  for (const k of Object.keys(server)) {
    for (const r of diff(server[k], contract[k])) fail(`library ${k} '${r}' is served but not in the contract`);
    for (const r of diff(contract[k], server[k])) fail(`library ${k} '${r}' is in the contract but not served`);
  }
}

// ---- support (server/support-http.mjs)
{
  const src = read('server/support-http.mjs');
  const actions = new Set([...src.matchAll(/action===?'([a-z-]+)'/g)].map(m => m[1]));
  for (const m of src.matchAll(/\[((?:'[a-z-]+',?)+)\]\.includes\(action\)/g)) for (const a of m[1].matchAll(/'([a-z-]+)'/g)) actions.add(a[1]);
  const c = bySource('server/support-http.mjs');
  const contractActions = new Set(c.map(o => o.path.match(/^\/support\/cases\/\{caseId\}\/([a-z-]+)/)?.[1]).filter(Boolean));
  for (const a of diff(actions, contractActions)) fail(`support action '${a}' is served but not in the contract`);
  for (const a of diff(contractActions, actions)) fail(`support action '${a}' is in the contract but not served`);
  for (const p of ['/support/me', '/support/cases']) if (!src.includes(`'${p}'`) || !c.some(o => o.path === p)) fail(`support path ${p} missing on one side`);
}

const counts = ['current', 'proposed', 'deprecated'].map(s => `${ops.filter(o => o.status === s).length} ${s}`).join(', ');
if (errors.length) {
  for (const e of errors) console.error(`::error::${e}`);
  console.error(`Contract check failed (${errors.length}). Operations: ${counts}.`);
  process.exit(1);
}
console.log(`Contract check passed. Operations: ${counts}.`);
