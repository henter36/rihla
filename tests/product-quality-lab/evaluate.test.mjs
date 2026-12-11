import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {digest, evaluate} from './evaluate.mjs';
import {compare} from './report.mjs';

const catalog = JSON.parse(await readFile(new URL('./catalog.json', import.meta.url)));
const [madrid, andalusia, riyadh] = catalog.cases.map(item => ({...catalog, ...item}));
const concert = {id: 'concert', state: 'scheduled', start: 1140, end: 1200};
const exhibit = {id: 'museum', state: 'scheduled', start: 1020, end: 1110};
const claim = {id: 'mint-concert-start', value: 1140, asserted: true};
const snapshot = (items, claims = [], protectedItems = []) => ({
  days: [{date: '2026-12-22', zone: 'Europe/Madrid', start: 540, end: 1260, activities: items}],
  claims, protected: protectedItems, protectedComplete: true,
});
function run(ref, stages, overrides = {}) {
  return {caseId: ref.id, revision: 'fixture-a', inputDigest: digest(JSON.stringify(ref.input)),
    sampleKind: 'synthetic', stages, ...overrides};
}

test('catalog has ten unique cases with dated sources or an explicit evidence gap', () => {
  assert.equal(new Set(catalog.cases.map(item => item.id)).size, 10);
  for (const ref of catalog.cases) {
    for (const fact of ref.facts) {
      assert.ok(fact.source?.readOn && fact.source.url.startsWith('https://') || fact.reason);
    }
  }
});

test('a bad assertion, missing activity and changed activity are separate observations', () => {
  const result = evaluate(madrid, run(madrid, {
    model: snapshot([exhibit, concert], [claim]),
    saved: snapshot([exhibit, concert], [claim]),
    displayed: snapshot([{...concert, state: 'preliminary'}], [{...claim, value: 1080}]),
  }));
  assert.equal(result.criticalFailures.length, 1);
  assert.deepEqual(result.loss.modelToDisplay.activities.missing, ['museum']);
  assert.deepEqual(result.loss.modelToDisplay.activities.changed.map(row => row.id), ['concert']);
  assert.deepEqual(result.loss.modelToDisplay.claims.changed, [{id: claim.id, fields: ['value']}]);
});

test('unknown evidence does not count as pass or fail', () => {
  const result = evaluate(riyadh, run(riyadh, {
    displayed: snapshot([], [{id: 'national-museum-hours', value: '09:00', asserted: true}]),
  }));
  assert.deepEqual(result.metrics.facts, {pass: 0, fail: 0, unknown: 2, total: 2});
  assert.equal(result.unverifiedAssertions.length, 1);
  assert.equal(result.loss.modelToDisplay.activities, null);
});

test('scheduled duplicates, overlaps, transfer conflicts and deleted protected items are reported', () => {
  const displayed = snapshot([exhibit,
    {...exhibit, start: 1050, transfer: {from: 'museum', minimum: 30}}]);
  const result = evaluate(andalusia, run(andalusia, {model: snapshot([exhibit]), displayed}));
  assert.deepEqual(result.feasibility.filter(row => row.status === 'fail').map(row => row.check),
    ['unique', 'overlap', 'transfer']);
  assert.equal(result.loss.modelToDisplay.activities.changed.length, 1);
  assert.deepEqual(result.protection, [{id: 'nasrid-fixture', status: 'fail'}]);
});

test('tool failure and interrupted reopen are judged from recorded observations', () => {
  const result = evaluate(madrid, run(madrid, {}, {recovery: [
    {id: 'works-after-tool-failure', value: true},
    {id: 'reopened-same-plan', value: false},
  ]}));
  assert.deepEqual(result.metrics.recovery, {pass: 1, fail: 1, unknown: 3, total: 5});
  assert.equal(result.metrics.feasibility, null);
});

test('comparison matches only compatible inputs and retains unpaired cases', () => {
  const baseline = evaluate(madrid, run(madrid, {displayed: snapshot([], [claim])}));
  const candidate = evaluate(madrid, run(madrid, {displayed: snapshot([])}, {revision: 'fixture-b'}));
  assert.equal(compare([baseline], [candidate])[0].differences.facts.unknown, 1);
  assert.equal(compare([baseline], [{...candidate, inputDigest: 'other'}]).length, 2);
  assert.throws(() => compare([baseline, baseline], []), /Ambiguous/);
});

test('reference adapter keeps replay projection distinct from observed display', async () => {
  const {madridReplayStages} = await import('./reference-plan.mjs');
  const {plan} = JSON.parse(await readFile(new URL('../../contracts/examples/proposed/reference-plan.json', import.meta.url)));
  const header = {caseId: 'MAD22-REFERENCE-01', runId: 'synthetic'};
  const raw = JSON.stringify({...header, plan});
  const replay = {...header, plan, networkExecuted: false, reportSha256: digest(raw)};
  const imported = madridReplayStages(raw, replay);
  assert.deepEqual(imported.stages.model, imported.replayProjection);
  assert.equal(imported.stages.displayed, undefined);
  assert.throws(() => madridReplayStages(raw + '\n', replay), /match/);
});

test('saved-file report includes digests and reproducible differences', async () => {
  const [{mkdtemp, writeFile, rm}, {join}, {tmpdir}, {report}] = await Promise.all([
    import('node:fs/promises'), import('node:path'), import('node:os'), import('./report.mjs'),
  ]);
  const folder = await mkdtemp(join(tmpdir(), 'rihla-quality-test-'));
  try {
    const baseline = JSON.stringify([run(madrid, {displayed: snapshot([], [claim])})]);
    const candidate = JSON.stringify([run(madrid, {displayed: snapshot([], [])}, {revision: 'fixture-b'})]);
    const beforePath = join(folder, 'baseline.json');
    const afterPath = join(folder, 'candidate.json');
    await Promise.all([writeFile(beforePath, baseline), writeFile(afterPath, candidate)]);
    const args = [new URL('./catalog.json', import.meta.url), beforePath, afterPath];
    const result = await report(...args);
    assert.equal(result.baselineSha256, digest(baseline));
    assert.equal(result.cases[0].differences.facts.pass, -1);
    assert.deepEqual(result, await report(...args));
  } finally {
    await rm(folder, {recursive: true});
  }
});
