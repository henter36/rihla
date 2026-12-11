// #529: proposed admin settings for AI tasks — shape and safety of the example.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const yaml = readFileSync(new URL('../contracts/openapi.yaml', import.meta.url), 'utf8');
const schema = name => JSON.parse(new RegExp(`^ {4}${name}: (.*)$`, 'm').exec(yaml)[1]);
const ex = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/admin-ai-tasks.json', import.meta.url), 'utf8'));

test('three proposed admin operations, staff session only', () => {
  for (const [path, method, id] of [['/admin/ai-tasks', 'get', 'listAdminAiTasks'], ['/admin/ai-tasks/{task}', 'put', 'updateAdminAiTask'], ['/admin/ai-tasks/{task}/history', 'get', 'readAdminAiTaskHistory']]) {
    const block = yaml.slice(yaml.indexOf(`  "${path}":\n    ${method}:`));
    assert.match(block.slice(0, 1200), new RegExp(`operationId: "${id}"[\\s\\S]*x-status: "proposed"[\\s\\S]*staffSession`));
  }
});

test('an update needs a reason and the revision it was based on', () => {
  assert.deepEqual(new Set(schema('AdminAiTaskUpdateProposed').required), new Set(['expectedRevision', 'reason', 'settings']));
  assert.equal(ex.update.response.revision, ex.update.request.expectedRevision + 1);
});

test('settings cover model, thinking, searches, tokens, per-day scaling and guidance', () => {
  const s = schema('AdminAiTaskSettingsProposed');
  assert.deepEqual(new Set(Object.keys(s.properties)), new Set(['enabled', 'guidance', 'maxOutputTokens', 'maxToolCalls', 'model', 'perDay', 'reasoningEffort',
    'tools', 'searchContextSize', 'fallbackModel', 'timeoutSeconds', 'costReferenceUsd']));
  assert.deepEqual(new Set(s.required), new Set(Object.keys(s.properties)));
  assert.equal(s.additionalProperties, false);
});

test('#542 phase 1: open task list, fixed text, triggers, timeout ceiling, cost reference is not a cap', () => {
  const t = schema('AdminAiTaskProposed');
  assert.equal(t.properties.task.enum, undefined);
  assert.equal(t.properties.task.pattern, '^[a-z][a-z_]{0,39}$');
  assert.equal(schema('AdminAiTaskHistoryProposed').properties.task.pattern, t.properties.task.pattern);
  assert.doesNotMatch(yaml.slice(yaml.indexOf('  "/admin/ai-tasks/{task}":'), yaml.indexOf('  "/admin/ai-tasks/{task}/history":') + 900), /- "plan_trip"/);
  for (const k of ['fixedInstructions', 'triggers']) assert.ok(t.required.includes(k), k);
  assert.ok(t.properties.hardLimits.required.includes('maxTimeoutSeconds'));
  assert.match(schema('AdminAiTaskSettingsProposed').properties.costReferenceUsd.description, /لا يمنع/);
  const runs = schema('AdminAiTaskHistoryProposed').properties.revisions.items.properties.runs;
  for (const k of ['fallbackRuns', 'overCostReference']) assert.ok(runs.required.includes(k), k);
});

test('the example keeps tools, fallback and timeout inside the catalog and the ceilings', () => {
  const models = new Map(ex.list.models.map(m => [m.id, m]));
  for (const t of [...ex.list.tasks, ex.update.response]) {
    const s = t.settings, m = models.get(s.model);
    assert.ok(s.tools.every(x => m.tools.includes(x)));
    assert.equal(s.searchContextSize === null, !s.tools.includes('web_search'));
    if (s.fallbackModel) { assert.notEqual(s.fallbackModel, s.model); assert.ok(s.tools.every(x => models.get(s.fallbackModel).tools.includes(x))); }
    assert.ok(s.timeoutSeconds <= t.hardLimits.maxTimeoutSeconds);
    assert.ok(t.fixedInstructions.length > 0 && t.triggers.length > 0);
  }
});

test('the example uses only catalog models and supported efforts within the model limit', () => {
  const models = new Map(ex.list.models.map(m => [m.id, m]));
  for (const t of [...ex.list.tasks, ex.update.response]) {
    const m = models.get(t.settings.model);
    assert.ok(m, t.settings.model);
    assert.ok(t.settings.reasoningEffort === null || m.reasoningEfforts.includes(t.settings.reasoningEffort));
    assert.ok(t.settings.maxOutputTokens <= Math.min(m.maxOutputTokens, t.hardLimits.maxOutputTokens));
    assert.ok(t.settings.maxToolCalls <= t.hardLimits.maxToolCalls);
  }
});

test('no provider secret anywhere in the example', () => {
  assert.doesNotMatch(JSON.stringify(ex), /sk-|api[_-]?key|Bearer|secret/i);
});
