// The safeguards register (owner request 2026-12-06): every retention period, send guard and
// operational limit is listed with who decided it and where the code enforces it. If the code
// changes or drops a safeguard, its evidence string disappears and this test fails, so the change
// cannot merge without updating the register — and so without review.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {render, load, current} from '../scripts/safeguards-report.mjs';

const register = load();
const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('every entry is complete: rule, area, decision, evidence', () => {
  const ids = new Set();
  for (const e of register.entries) {
    assert.match(e.id, /^[a-z]+\.[a-z0-9-]+$/, e.id);
    assert.ok(!ids.has(e.id), `duplicate ${e.id}`);
    ids.add(e.id);
    assert.ok(e.area && e.rule && e.rule.length > 10, `${e.id}: area and rule`);
    assert.ok(['owner', 'provisional', 'design'].includes(e.decision?.by), `${e.id}: decision.by`);
    assert.ok(e.decision.ref, `${e.id}: decision.ref`);
    if (e.decision.by === 'owner') assert.match(e.decision.date ?? '', /^\d{4}-\d{2}(-\d{2})?$/, `${e.id}: owner decisions carry a date`);
    if (e.decision.by === 'provisional') {
      assert.ok(e.decision.why, `${e.id}: say why it is provisional`);
      assert.ok(e.value, `${e.id}: a provisional entry is a value awaiting a decision`);
    }
    assert.ok(Array.isArray(e.evidence) && e.evidence.length, `${e.id}: evidence`);
  }
});

test('every safeguard is still enforced where the register says', () => {
  const missing = [];
  for (const e of register.entries) {
    for (const v of e.evidence) {
      if (!existsSync(new URL(`../${v.file}`, import.meta.url))) missing.push(`${e.id}: ${v.file} is gone`);
      else if (!read(v.file).includes(v.contains)) missing.push(`${e.id}: «${v.contains}» no longer in ${v.file}`);
    }
  }
  assert.deepEqual(missing, [], 'a safeguard changed in code: update docs/RIHLA_SAFEGUARDS.json (and its decision) in the same PR');
});

test('the owner-decided values match what the traveler is told', () => {
  const byId = Object.fromEntries(register.entries.map(e => [e.id, e]));
  assert.equal(byId['mail.retention'].value, '90 يومًا بعد انتهاء الرحلة');
  assert.equal(byId['mail.retention'].decision.by, 'owner');
  assert.match(read('contracts/examples/proposed/privacy.json'), /حتى 90 يومًا بعد انتهاء الرحلة/);
  // 91 × DAY from the start of the last day = 90 days after the trip ends.
  assert.match(read('server/booking-message-store.mjs'), /Date\.parse\(date\)\+91\*DAY/);
});

test('the readable register is generated from the JSON and up to date', () => {
  assert.equal(current(), render(register), 'run: node scripts/safeguards-report.mjs');
  const md = render(register);
  assert.match(md, /## تحتاج قرارك/);
  for (const e of register.entries.filter(x => x.decision.by === 'provisional')) assert.ok(md.includes(e.value), e.id);
});
