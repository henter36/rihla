// Proves the advisory S2259 rule (rihla-rules.mjs) against the shapes SonarCloud reported on #394
// and #402, and against correct code it must leave alone. Runs in CI after setup.sh:
//   node scripts/sonarjs/check-rihla-rules.mjs <dir with node_modules/eslint>
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import rihla from './rihla-rules.mjs';

const dir = process.argv[2];
if (!dir) { console.error('usage: check-rihla-rules.mjs <sonarjs install dir>'); process.exit(2); }
const {Linter} = await import(pathToFileURL(join(dir, 'node_modules/eslint/lib/api.js')).href);
const linter = new Linter({configType: 'flat'});
const lint = code => linter.verify(code, [{plugins: {rihla}, rules: {'rihla/optional-then-direct': 'warn'}, languageOptions: {ecmaVersion: 'latest', sourceType: 'module'}}]);

// Reported by SonarCloud (S2259): must be found.
export const BAD = {
  '#394 return-plan-origin.mjs:36': "function f(choice,selected){ if(choice.kind==='selected_place'&&selected?.placeId===choice.placeId&&label(selected.label)) return 1; }",
  '#402 return-plan-destination.mjs:27 (first)': "function f(choice,resolved){ if(choice?.kind==='selected_place'&&validId(choice.placeId)&&resolved?.placeId===choice.placeId&&label(resolved.label)) return 1; }",
  '#402 return-plan-destination.mjs:27 (null only)': "function f(choice){ if(choice?.kind==='home_base') return 0; if(choice!==null&&choice.kind==='selected_place') return 1; }",
};
// Correct code: must stay silent.
export const GOOD = {
  'fixed in #394': "function f(choice,selected){ if(selected!==null&&choice.kind==='x'&&selected?.placeId===choice.placeId&&label(selected?.label)) return 1; }",
  'fixed in #402': "function f(choice){ if(choice?.kind==='home_base') return 0; if(choice!=null&&choice.kind==='x') return 1; }",
  'literal comparison proves it': "const f=r=>r?.status==='provider_response'&&r.source==='Google Maps';",
  'truthy optional proves it': "const f=s=>!!s?.days?.length&&s.days.every(d=>d);",
  'typeof proves it': "const f=x=>typeof x?.id==='string'&&x.id.length>0;",
  'Number.is* proves it': "const f=p=>Number.isSafeInteger(p?.adults)&&p.adults>=1;",
  'listed includes proves it': "const f=c=>['a','b'].includes(c?.type)&&c.visit>0;",
  'guard first': "const f=x=>x!=null&&x.a===1&&x?.b;",
  'no optional at all': "const f=x=>x.a&&x.b;",
  'other function': "const g=x=>x?.a; function h(x){ return x!==null&&x.b; }",
};
let failed = 0;
for (const [name, code] of Object.entries(BAD)) {
  const n = lint(code).filter(m => m.ruleId === 'rihla/optional-then-direct').length;
  if (n < 1) { failed++; console.error(`missed: ${name}`); }
}
for (const [name, code] of Object.entries(GOOD)) {
  const out = lint(code);
  const fatal = out.filter(m => m.fatal);
  assert.equal(fatal.length, 0, `${name}: ${fatal.map(m => m.message).join(' ')}`);
  const n = out.filter(m => m.ruleId === 'rihla/optional-then-direct').length;
  if (n) { failed++; console.error(`false positive: ${name}`); }
}
console.log(`advisory S2259 rule: ${Object.keys(BAD).length} SonarCloud cases, ${Object.keys(GOOD).length} correct cases, ${failed} failures`);
process.exit(failed ? 1 : 0);
