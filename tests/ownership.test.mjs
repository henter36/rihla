import test from 'node:test';
import assert from 'node:assert/strict';
import {check} from '../scripts/check-ownership.mjs';

test('ui branch may change mobile and admin', () => {
  assert.deepEqual(check({files: ['mobile/App.js', 'admin/library.html', 'docs/ux/x.md'], branch: 'ui/trips', labels: []}), []);
});
test('ui branch may not change server or core', () => {
  const e = check({files: ['mobile/App.js', 'server/index.mjs', 'core/src/engine.ts'], branch: 'ui/trips', labels: []});
  assert.equal(e.length, 2);
});
test('core branch may not change mobile', () => {
  assert.equal(check({files: ['server/index.mjs', 'mobile/App.js'], branch: 'core/actions', labels: []}).length, 1);
});
test('contracts need the contract label', () => {
  assert.equal(check({files: ['contracts/openapi.yaml'], branch: 'core/actions', labels: []}).length, 1);
  assert.deepEqual(check({files: ['contracts/openapi.yaml'], branch: 'core/actions', labels: ['contract']}), []);
});
test('shared files need the shared label', () => {
  assert.equal(check({files: ['.github/workflows/verify.yml'], branch: 'chore/ci', labels: []}).length, 1);
  assert.deepEqual(check({files: ['.github/workflows/verify.yml'], branch: 'chore/ci', labels: ['shared']}), []);
});
test('tests and other docs are unrestricted', () => {
  assert.deepEqual(check({files: ['tests/api.test.mjs', 'docs/RIHLA_PRD_v1.2_ar.md'], branch: 'ui/x', labels: []}), []);
});
