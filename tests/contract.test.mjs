import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('contracts/openapi.yaml matches the server routers', () => {
  const r = spawnSync(process.execPath, ['scripts/check-contract.mjs'], {encoding: 'utf8'});
  assert.equal(r.status, 0, r.stderr || r.stdout);
});
