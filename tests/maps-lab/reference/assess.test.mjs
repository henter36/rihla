import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {assess} from './assess.mjs';

const load = name => {
  const bytes = readFileSync(new URL(name, import.meta.url));
  return {data:JSON.parse(bytes),sha256:createHash('sha256').update(bytes).digest('hex')};
};
const inputs = () => ({
  reference:load('cases.json'),capture:load('example-capture.json'),reviews:load('example-reviews.json'),
});

test('assesses only matched corridors with documented metrics and reports distinct denominators', () => {
  const result = assess(inputs());
  assert.deepEqual(result.coverage,{total:3,geometryMatched:2,distanceCompared:1,timeCompared:1});
  assert.equal(result.cases[0].distance.absoluteError,40);
  assert.equal(result.cases[1].status,'different');
  assert.equal(result.cases[1].distance,null);
  assert.equal(result.cases[2].time.basis,'published visitor estimate');
});

test('rejects a review that refers to a different capture', () => {
  const input = inputs();
  input.reviews.data[0].captureSha256 = '0'.repeat(64);
  assert.throws(() => assess(input),/mismatched evidence fingerprints/);
});

test('shows unreviewed, unavailable and missing cases without numeric estimates', () => {
  const input = inputs();
  input.reviews.data = [];
  input.capture.data.samples.pop();
  input.capture.data.samples[1].status = 'unavailable';
  const result = assess(input);
  assert.deepEqual(result.cases.map(row=>row.status),['unreviewed','provider_unavailable','no_capture']);
  assert.deepEqual(result.coverage,{total:3,geometryMatched:0,distanceCompared:0,timeCompared:0});
});

test('rejects a changed normalized value under an unchanged fingerprint', () => {
  const input = inputs();
  input.capture.data.samples[0].meters += 100;
  assert.throws(() => assess(input), /Normalized route capture fingerprint mismatch/);
});
