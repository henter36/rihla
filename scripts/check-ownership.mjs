#!/usr/bin/env node
// Enforces the area ownership agreed in docs/COLLABORATION_ar.md without
// needing GitHub branch protection (unavailable on this plan).
//   ui/*   branches may not change the core area.
//   core/* branches may not change the ui area.
//   Any change to contracts/ needs the `contract` label.
//   Any change to other shared files needs the `shared` label.
// Inputs (env): BASE_SHA, HEAD_SHA, HEAD_REF, LABELS (JSON array of names).
import {execFileSync} from 'node:child_process';

export const AREAS = {
  ui: ['mobile/', 'admin/', 'docs/ux/'],
  core: ['server/', 'core/', 'scripts/research-'],
};
export const CONTRACT = ['contracts/'];
export const SHARED = ['.github/', 'AGENTS.md', 'CLAUDE.md', 'docs/COLLABORATION_ar.md', 'package.json', 'scripts/check-ownership.mjs', 'scripts/check-contract.mjs', '.env.example'];

const under = (file, prefixes) => prefixes.some(p => file === p || file.startsWith(p));

export function check({files, branch, labels}) {
  const errors = [];
  let owner = null;
  if (branch.startsWith('ui/')) owner = 'ui';
  else if (branch.startsWith('core/')) owner = 'core';
  if (owner) {
    const other = owner === 'ui' ? 'core' : 'ui';
    for (const f of files) if (under(f, AREAS[other])) errors.push(`${f}: belongs to the ${other} area; a ${owner}/ branch may not change it. Open an issue labelled '${other}' instead.`);
  }
  if (files.some(f => under(f, CONTRACT)) && !labels.includes('contract')) errors.push(`contracts/ changed: add the 'contract' label (owner approval required before merge).`);
  const shared = files.filter(f => under(f, SHARED));
  if (shared.length && !labels.includes('shared')) errors.push(`shared files changed (${shared.join(', ')}): add the 'shared' label.`);
  return errors;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const {BASE_SHA, HEAD_SHA, HEAD_REF = '', LABELS = '[]'} = process.env;
  if (!BASE_SHA || !HEAD_SHA) { console.error('BASE_SHA and HEAD_SHA are required'); process.exit(2); }
  // Absolute path: do not resolve git through a writable PATH (CI runner image ships /usr/bin/git).
  const git = process.env.GIT_BIN || '/usr/bin/git';
  const files = execFileSync(git, ['diff', '--name-only', `${BASE_SHA}...${HEAD_SHA}`], {encoding: 'utf8'}).split('\n').filter(Boolean);
  let labels;
  try { labels = JSON.parse(LABELS); } catch { labels = []; }
  const errors = check({files, branch: HEAD_REF, labels});
  if (!HEAD_REF.startsWith('ui/') && !HEAD_REF.startsWith('core/')) console.log(`::notice::Branch '${HEAD_REF}' has no ui/ or core/ prefix; only label rules apply.`);
  if (errors.length) {
    for (const e of errors) {
      console.error(`::error::${e}`);
    }
    process.exit(1);
  }
  console.log(`Ownership check passed for ${files.length} changed files on '${HEAD_REF}'.`);
}
