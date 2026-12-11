// #529: admin page for AI task settings, on the proposed example.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {aiTaskCards, aiUpdate, aiUpdateError, aiHistoryRows, effectiveLimits, outputCostCeiling, effortsFor, sectionsFor} from '../admin/console-model.mjs';

const ex = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/admin-ai-tasks.json', import.meta.url), 'utf8'));
const {tasks, models} = ex.list;
const plan = tasks.find(t => t.task === 'plan_trip');
const mail = tasks.find(t => t.task === 'booking_mail');
const now = Date.parse('2026-12-11T10:00:00Z');
const form = over => ({model: 'gpt-6.2-astra', reasoningEffort: 'high', maxToolCalls: '16', maxOutputTokens: '32000', perDayToolCalls: '8', perDayOutputTokens: '8000', enabled: true, guidance: 'g', reason: 'سبب واضح',
  tools: ['web_search'], searchContextSize: 'high', fallbackModel: 'gpt-6.1-terra', timeoutSeconds: '600', costReferenceUsd: '2.5', ...over});

test('the section appears only when the server answers the AI tasks', () => {
  assert.ok(sectionsFor({ai: ex.list}).some(s => s.id === 'ai'));
  assert.ok(!sectionsFor({}).some(s => s.id === 'ai'));
});

test('per-day budgets: base plus days, capped by the model and the code', () => {
  assert.deepEqual(effectiveLimits(plan, models, 7), {toolCalls: 72, outputTokens: 88000});
  assert.deepEqual(effectiveLimits(plan, models, 30), {toolCalls: 200, outputTokens: 128000});
  assert.deepEqual(effectiveLimits(mail, models, 7), {toolCalls: 0, outputTokens: 4000});
  assert.equal(outputCostCeiling(plan, models, 7), 3.52);
});

test('cards show model, thinking, searches, tokens and the 7-day budget in words', () => {
  const [c] = aiTaskCards(ex.list, {days: 7, now});
  const rows = Object.fromEntries(c.rows);
  assert.equal(rows['النموذج'], 'GPT-6.2 Astra');
  assert.equal(rows['مستوى التفكير'], 'عالٍ');
  assert.equal(rows['عمليات البحث'], '16 + 8 لكل يوم');
  assert.equal(rows['لرحلة 7 أيام'], 'حتى 72 عملية بحث و88,000 رمز');
  assert.match(rows['أعلى تكلفة للرد'], /^3\.52 \$/);
  assert.equal(c.missingModel, false);
  const odd = aiTaskCards({...ex.list, tasks: [{...plan, settings: {...plan.settings, model: 'gone'}}]}, {now})[0];
  assert.equal(odd.missingModel, true);
});

test('efforts follow the chosen model', () => {
  assert.deepEqual(effortsFor(models, 'gpt-6.2-astra'), ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.ok(effortsFor(models, 'gpt-6.1-terra').includes('none'));
});

test('a valid form becomes the PUT body with the revision it was based on', () => {
  const {errors, body} = aiUpdate(plan, models, form({reasoningEffort: 'xhigh'}));
  assert.deepEqual(errors, []);
  assert.deepEqual(body, {expectedRevision: plan.revision, reason: 'سبب واضح', settings: {model: 'gpt-6.2-astra', reasoningEffort: 'xhigh', maxToolCalls: 16, maxOutputTokens: 32000, perDay: {toolCalls: 8, outputTokens: 8000}, enabled: true, guidance: 'g',
    tools: ['web_search'], searchContextSize: 'high', fallbackModel: 'gpt-6.1-terra', timeoutSeconds: 600, costReferenceUsd: 2.5}});
});

test('nothing is sent past a limit, without a reason, or with an unsupported effort', () => {
  for (const bad of [{maxOutputTokens: '129000'}, {maxToolCalls: '201'}, {maxToolCalls: '1.5'}, {reason: ' '}, {model: 'nope'}, {model: 'gpt-6.2-astra', reasoningEffort: 'none'}, {guidance: 'x'.repeat(20001)}]) {
    const r = aiUpdate(plan, models, form(bad));
    assert.equal(r.body, null, JSON.stringify(bad).slice(0, 40));
    assert.ok(r.errors.length);
  }
  const quiet = aiUpdate(mail, models, form({model: 'gpt-6.1-terra', reasoningEffort: 'low', maxToolCalls: '0', maxOutputTokens: '4000', tools: [], searchContextSize: 'high', fallbackModel: '', timeoutSeconds: '60', costReferenceUsd: ''})).body.settings;
  assert.deepEqual([quiet.perDay, quiet.tools, quiet.searchContextSize, quiet.fallbackModel, quiet.costReferenceUsd], [null, [], null, null, null]);
});

test('#542: tools, search depth, fallback, timeout and cost reference are checked before sending', () => {
  for (const bad of [{tools: ['web_search', 'telepathy']}, {searchContextSize: ''}, {fallbackModel: 'gpt-6.2-astra'}, {fallbackModel: 'nope'},
    {timeoutSeconds: '901'}, {timeoutSeconds: '5'}, {costReferenceUsd: '-1'}, {costReferenceUsd: '1.234'}, {costReferenceUsd: 'abc'}]) {
    const r = aiUpdate(plan, models, form(bad));
    assert.equal(r.body, null, JSON.stringify(bad));
    assert.ok(r.errors.length);
  }
  assert.equal(aiUpdate(mail, models, form({model: 'gpt-6.1-terra', reasoningEffort: 'low', maxToolCalls: '0', maxOutputTokens: '4000', fallbackModel: '', timeoutSeconds: '121'})).body, null);
  const noRef = aiUpdate(plan, models, form({costReferenceUsd: '  '}));
  assert.equal(noRef.body.settings.costReferenceUsd, null);
});

test('#542: cards show tools, fallback, timeout, reference and triggers; the reference only warns', () => {
  const [c, m] = aiTaskCards(ex.list, {days: 7, now});
  const rows = Object.fromEntries(c.rows);
  assert.equal(rows['الأدوات'], 'بحث الويب (عمق عالٍ)');
  assert.equal(rows['النموذج الاحتياطي'], 'GPT-6.1 Terra');
  assert.equal(rows['المهلة'], '600 ث (السقف 900 ث)');
  assert.equal(rows['مرجع التكلفة'], '2.5 $ للتشغيل · للقياس فقط');
  assert.equal(rows['متى تعمل'], 'عند الطلب: عند طلب المسافر إعداد رحلة');
  assert.match(c.costWarning, /3\.52 \$.*2\.5 \$.*لا يُمنع التشغيل/);
  assert.equal(c.fixed.text, plan.fixedInstructions);
  assert.equal(c.fixed.fingerprint, plan.fixedInstructionsFingerprint);
  const mr = Object.fromEntries(m.rows);
  assert.deepEqual([mr['الأدوات'], mr['النموذج الاحتياطي'], mr['مرجع التكلفة'], m.costWarning], ['بلا أدوات', 'بلا احتياطي', 'لا مرجع', null]);
  assert.equal(aiTaskCards({...ex.list, tasks: [{...plan, settings: {...plan.settings, costReferenceUsd: 5}}]}, {now})[0].costWarning, null);
  assert.equal(aiTaskCards({...ex.list, tasks: [{...plan, settings: {...plan.settings, fallbackModel: 'gone'}}]}, {now})[0].missingFallback, true);
});

test('#542: a task the server adds later still renders, without a contract change', () => {
  const later = {...mail, task: 'trip_followup', label: 'المتابعة أثناء الرحلة', triggers: [{kind: 'scheduled', label: 'كل صباح أثناء الرحلة'}]};
  const [c] = aiTaskCards({...ex.list, tasks: [later]}, {now});
  assert.equal(c.task, 'trip_followup');
  assert.equal(Object.fromEntries(c.rows)['متى تعمل'], 'مجدولة: كل صباح أثناء الرحلة');
});

test('server refusals say what happened; nothing changed', () => {
  assert.match(aiUpdateError(409), /شخص آخر/);
  assert.match(aiUpdateError(422), /رفض الخادم/);
  assert.match(aiUpdateError(500), /لم يتغير شيء/);
});

test('history reads as who, why, what changed and how runs went', () => {
  const rows = aiHistoryRows(ex.history, now);
  assert.equal(rows[1].changes, 'النموذج: gpt-5-mini ← gpt-6.2-astra، مستوى التفكير: منخفض ← عالٍ، حد الرد: 25,000 ← 32,000');
  assert.equal(rows[1].runs, '3 من 3 ناجحة · 210 ث · 1.4 $ · تقييم 88 · 1 بالاحتياطي');
  assert.equal(rows[0].runs, 'لا تشغيلات');
  assert.equal(rows[2].by, 'الإعداد الافتراضي');
});

test('the page writes only the AI-task update and never shows a key field', () => {
  const page = readFileSync(new URL('../admin/console.mjs', import.meta.url), 'utf8');
  assert.match(page, /const WRITE = \/\^\\\/admin\\\/ai-tasks\\\/\[a-z_\]\{1,40\}\$\/;/);
  assert.match(page, /method === 'PUT' && WRITE\.test\(path\)/);
  assert.doesNotMatch(page + readFileSync(new URL('../admin/console.html', import.meta.url), 'utf8'), /api[_-]?key|OPENAI_API/i);
});
