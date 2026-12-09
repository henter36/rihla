// Counted minutes and hours read correctly in Arabic everywhere (#312 acceptance: «5 دقيقة»).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const f = require('../mobile/ui/format.cjs');
const dm = require('../mobile/ui/day-model.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('minutes and hours agree with the number', () => {
  assert.deepEqual([0, 1, 2, 3, 5, 10, 11, 25, 100].map(n => f.minutes(n)), ['0 دقيقة', 'دقيقة واحدة', 'دقيقتان', '3 دقائق', '5 دقائق', '10 دقائق', '11 دقيقة', '25 دقيقة', '100 دقيقة']);
  assert.deepEqual([1, 2, 3, 12].map(n => f.hours(n)), ['ساعة واحدة', 'ساعتان', '3 ساعات', '12 ساعة']);
  assert.deepEqual([f.minutes(2, true), f.hours(2, true), f.hours(3, true)], ['دقيقتين', 'ساعتين', '3 ساعات'], 'after «قبل»، «يوفّر»: the oblique dual');
  assert.equal(f.minutes(-1), null);
  assert.equal(dm.duration(65), 'ساعة و5 دقائق');
  assert.equal(dm.duration(5), '5 دقائق');
});

test('no screen writes a bare number before «دقيقة» or «ساعة» any more', () => {
  for (const file of ['mobile/ui/components.js', 'mobile/ui/day-model.cjs', 'mobile/ui/mail-model.cjs', 'mobile/ui/new-trip-model.cjs']) {
    // `${k} ساعة` inside an arabicCount form is the 11+ case, which is correct.
    assert.doesNotMatch(read(file), /\$\{(?!k\})[^}]*\} (دقيقة|ساعة)`/, file);
  }
  assert.match(read('mobile/ui/components.js'), /fmt\.minutes\(item\.minutes\)/, 'the transition row');
});
