// CI (owner, 2026-12-07): fewer runs with the same assurance. Branch feedback stops only when an
// open pull request into main covers the push; the SonarJS check it ran now also runs in verify on
// every pull request; no false success from the SonarJS check (#90); merge only on a fresh main.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sonarCheck, sonarMarkdown, GATE_RULES, ADVISORY_RULES, diagnostic} from '../scripts/sonar-local.mjs';
import {feedbackDecision, verifyCovers} from '../scripts/feedback-gate.mjs';
import {mergeGate, REQUIRED, testedPair, clean} from '../scripts/merge-gate.mjs';
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// ── SonarJS check (#90) ──
const DIFF = '@@ -0,0 +1,3 @@\n';
const git = (names = 'server/a.mjs\nREADME.md\n', diffStatus = 0) => argv => (argv[1] === '--name-only' ? {status: 0, stdout: names} : {status: diffStatus, stdout: DIFF, stderr: diffStatus ? 'fatal: bad revision' : ''});
const base = {base: 'b', head: 'h', cwd: '/w', eslintJs: '/t/eslint.js', config: '/t/c.mjs', exists: () => true, roots: ['/w/', '/t']};
const result = messages => [{filePath: '/w/server/a.mjs', messages}];
const lint = (status, out, extra = {}) => () => ({status, stdout: typeof out === 'string' ? out : JSON.stringify(out), stderr: '', ...extra});

test('SonarJS: findings on changed lines only; a gate rule fails, maintenance notes do not', () => {
  const gateRule = [...GATE_RULES][0];
  const r = sonarCheck({...base, git: git(), eslint: lint(1, result([{ruleId: gateRule, line: 2, message: 'x'}, {ruleId: 'sonarjs/cognitive-complexity', line: 3, message: 'y'}, {ruleId: gateRule, line: 9, message: 'old line'}]))});
  assert.equal(r.ok, false);
  assert.deepEqual([r.gate.length, r.other.length], [1, 1]);
  assert.match(sonarMarkdown(r), /❌ 1 ملاحظة موثوقية\/أمان/);
  const clean = sonarCheck({...base, git: git(), eslint: lint(0, result([{ruleId: 'sonarjs/todo-tag', line: 1, message: 'z'}]))});
  assert.deepEqual([clean.ok, clean.other.length], [true, 1]);
  const none = sonarCheck({...base, git: git('README.md\n'), eslint: () => assert.fail('no JS: eslint not run')});
  assert.equal(none.ok, true);
  assert.match(sonarMarkdown(none), /لا ملفات JavaScript متغيرة/);
});

test('SonarJS: every way the tool can fail is a failure, never a pass (#90)', () => {
  const cases = [
    ['TOOL_MISSING', {exists: () => false, eslint: lint(0, '[]')}],
    ['TOOL_MISSING', {eslintJs: undefined, eslint: lint(0, '[]')}],
    ['SPAWN_FAILED', {eslint: () => ({status: null, stdout: '', error: new Error('spawn /t/eslint.js ENOENT')})}],
    ['ESLINT_ERROR', {eslint: lint(2, '', {stderr: 'Oops! Something went wrong at /t/x'})}],
    ['JSON_INVALID', {eslint: lint(1, '{"broken')}],
    ['JSON_INVALID', {eslint: lint(0, '{"not":"array"}')}],
    ['PARSE_ERROR', {eslint: lint(1, result([{ruleId: null, fatal: true, line: 4, message: 'Parsing error: Unexpected token'}]))}],
    ['FILES_NOT_SCANNED', {eslint: lint(0, '[]')}],
    ['GIT_DIFF_FAILED', {git: () => ({status: 128, stdout: '', stderr: 'fatal: bad object'})}],
    ['GIT_DIFF_FAILED', {git: git(undefined, 128), eslint: lint(0, result([]))}],
  ];
  for (const [error, over] of cases) {
    const r = sonarCheck({...base, git: git(), ...over});
    assert.equal(r.ok, false, error);
    assert.equal(r.error, error);
    assert.match(sonarMarkdown(r), /لا يُعد الفحص ناجحًا/);
  }
  assert.equal(diagnostic('Error at /t/sonarjs/x.js\nline2\nline3\nline4', ['/t']), 'Error at …/sonarjs/x.js ⏎ line2 ⏎ line3', 'runner paths stripped, three lines');
  assert.equal(diagnostic('x'.repeat(500)).length, 300);
});

// ── Branch feedback: skip only when a pull request into main covers the push ──
const PUSHED = 'c'.repeat(40);
const pr = (over = {}) => ({number: 7, state: 'open', draft: false, base: {ref: 'main'}, head: {ref: 'core/x', sha: PUSHED, repo: {full_name: 'o/r'}}, ...over});
const answer = (body, status = 200) => async () => ({ok: status < 400, status, json: async () => body});
const VERIFY = read('.github/workflows/verify.yml');
const ask = over => feedbackDecision({event: 'push', repo: 'o/r', branch: 'core/x', sha: PUSHED, token: 't', verifyYml: VERIFY, ...over});

test('branch feedback: open pull request into main → skipped; no pull request → runs', async () => {
  assert.equal((await ask({fetcher: answer([pr()])})).run, false);
  assert.equal((await ask({fetcher: answer([])})).run, true, 'closed (no open PR) → runs');
  assert.equal((await ask({fetcher: answer([pr()])})).run, false, 'reopened = open again → skipped');
  assert.equal((await ask({fetcher: answer([pr({base: {ref: 'release'}})])})).run, true, 'into another base → runs');
  assert.equal((await ask({fetcher: answer([pr({head: {ref: 'core/x', sha: PUSHED, repo: {full_name: 'fork/r'}}})])})).run, true, 'same branch name from a fork → runs');
  assert.equal((await ask({fetcher: answer([pr({draft: true})])})).run, true, 'draft → runs');
  assert.equal((await ask({fetcher: answer([pr({head: {ref: 'core/x', sha: 'd'.repeat(40), repo: {full_name: 'o/r'}}})])})).run, true, 'PR head is not the pushed commit (yet) → runs');
  assert.equal((await ask({sha: '', fetcher: answer([pr()])})).run, true, 'unknown pushed commit → runs');
  assert.equal((await ask({fetcher: answer([{...pr(), draft: undefined}])})).run, true, 'draft unknown → runs');
  assert.equal(verifyCovers(VERIFY), true);
  assert.equal((await ask({verifyYml: 'name: RIHLA verification (old, no shared SonarJS)', fetcher: () => assert.fail('not asked')})).run, true, 'branch still carrying the old verify → runs');
  assert.equal((await ask({verifyYml: null, fetcher: () => assert.fail('not asked')})).run, true, 'verify.yml unreadable → runs');
  let url;
  await ask({fetcher: async u => { url = u; return {ok: true, status: 200, json: async () => []}; }});
  assert.match(url, /state=open&base=main&head=o%3Acore%2Fx$/);
});

test('branch feedback: a manual run and any unconfirmed answer always run', async () => {
  assert.equal((await ask({event: 'workflow_dispatch', fetcher: () => assert.fail('not asked')})).run, true);
  assert.equal((await ask({fetcher: answer({message: 'Server Error'}, 500)})).run, true);
  assert.equal((await ask({fetcher: answer({message: 'Bad credentials'}, 401)})).run, true);
  assert.equal((await ask({fetcher: async () => { throw new Error('network down'); }})).run, true);
  assert.equal((await ask({fetcher: async () => ({ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); }})})).run, true);
  assert.equal((await ask({fetcher: answer({not: 'a list'})})).run, true);
  assert.equal((await ask({token: '', fetcher: () => assert.fail('no token: not asked')})).run, true);
});

// ── Merge gate: proof that verify tested this head merged with the current main ──
const HEAD = 'a'.repeat(40), MAIN = 'f'.repeat(40), OLD = 'e'.repeat(40), MERGE = 'b'.repeat(40);
const T = iso => `2026-12-07T${iso}Z`;
const APP = {verify: 'github-actions', ownership: 'github-actions', 'SonarCloud Code Analysis': 'sonarqubecloud'};
let nextId = 1;
const check = (name, conclusion = 'success', at = '05:00:00', over = {}) => ({id: nextId++, name, app: {slug: APP[name]}, status: 'completed', conclusion, started_at: T(at), ...over});
const tested = (base = MAIN, head = HEAD) => [{title: 'RIHLA_TESTED', message: `base=${base} head=${head} merge=${MERGE}`}];
function gh({pull = {}, main = MAIN, runs = REQUIRED.map(c => check(c.name)), notes = tested()} = {}) {
  return async url => {
    let body = {check_runs: runs};
    if (url.includes('/pulls/')) body = {state: 'open', draft: false, mergeable: true, base: {ref: 'main'}, head: {sha: HEAD}, ...pull};
    else if (url.endsWith('/commits/main')) body = {sha: main};
    else if (url.includes('/annotations')) body = notes;
    return {ok: true, status: 200, json: async () => body};
  };
}
const gate = fetcher => mergeGate({repo: 'o/r', pr: 5, token: 't', fetcher});
const blocked = async (opts, pattern) => {
  const r = await gate(gh(opts));
  assert.equal(r.ok, false, String(pattern));
  assert.match(r.problems.join(' | '), pattern);
};

test('merge gate: passes on proof that verify tested this head on the current main', async () => {
  const r = await gate(gh());
  assert.deepEqual([r.ok, r.head, r.main], [true, HEAD, MAIN]);
  assert.deepEqual(testedPair(tested()), {base: MAIN, head: HEAD, merge: MERGE});
  assert.equal(testedPair([{title: 'RIHLA_TESTED', message: 'base=x head=y merge=z'}]), null);
});

test('merge gate: blocks on anything not proven (GPT review on #324)', async () => {
  await blocked({main: 'd'.repeat(40), notes: tested(OLD)}, /tested on main eeeeeee; main is now ddddddd/);
  await blocked({notes: tested(MAIN, 'd'.repeat(40))}, /tested head ddddddd/);
  await blocked({notes: []}, /no RIHLA_TESTED record/);
  // The newest run decides; an older success never stands in for it.
  await blocked({runs: [...REQUIRED.map(c => check(c.name)), check('verify', null, '06:00:00', {status: 'in_progress'})]}, /verify: newest run is in_progress/);
  await blocked({runs: [...REQUIRED.map(c => check(c.name)), check('verify', 'cancelled', '06:00:00')]}, /verify: newest run cancelled/);
  await blocked({runs: [check('verify'), check('ownership'), check('SonarCloud Code Analysis', 'failure')]}, /SonarCloud Code Analysis: newest run failure/);
  await blocked({runs: [check('verify'), check('ownership')]}, /SonarCloud Code Analysis: no run from sonarqubecloud/);
  await blocked({runs: [check('verify', 'success', '05:00:00', {app: {slug: 'someone-else'}}), check('ownership'), check('SonarCloud Code Analysis')]}, /verify: no run from github-actions/);
  await blocked({pull: {mergeable: null}}, /not confirmed it mergeable \(null\)/);
  await blocked({pull: {mergeable: false}}, /not confirmed it mergeable \(false\)/);
  await blocked({pull: {draft: true}}, /not confirmed ready \(draft: true\)/);
  await blocked({pull: {draft: undefined}}, /not confirmed ready \(draft: undefined\)/);
  // A newer run that is queued has no start time yet: it still decides (GPT re-review on #324).
  for (const status of ['queued', 'pending', 'waiting']) {
    await blocked({runs: [...REQUIRED.map(c => check(c.name, 'success', '05:00:00')), check('verify', null, '00:00:00', {status, started_at: null})]}, new RegExp(`verify: newest run is ${status}`));
  }
  await blocked({runs: [...REQUIRED.map(c => check(c.name)), check('verify', 'success', '05:00:00', {id: 'x'})]}, /verify: a run without a valid id/);
  await blocked({pull: {state: 'closed'}}, /is closed/);
  await blocked({pull: {base: {ref: 'dev'}}}, /not main/);
  await blocked({pull: {head: {sha: '../../evil'}}}, /unexpected head or main commit/);
  await blocked({main: 'not-a-sha'}, /unexpected head or main commit/);
  assert.deepEqual((await mergeGate({repo: '../x', pr: 5, token: 't', fetcher: () => assert.fail('not asked')})).problems, ['invalid repository or pull request number']);
  const down = await gate(async () => ({ok: false, status: 502, json: async () => ({})}));
  assert.deepEqual([down.ok, /cannot read/.test(down.problems[0])], [false, true]);
  assert.equal(clean('a\nb\r\u001b[31mc'), 'a b [31mc');
});

// ── The workflows say what the tests assume ──
test('workflows: every feedback step after the gate is guarded; verify runs the same SonarJS check on pull requests', () => {
  const fb = read('.github/workflows/branch-feedback.yml'), verify = read('.github/workflows/verify.yml');
  assert.match(fb, /workflow_dispatch:/, 'manual run stays available');
  assert.match(fb, /id: gate\n\s+continue-on-error: true/, 'a crashing gate never stops the report');
  const steps = fb.split('\n      - name: ').slice(1);
  const after = steps.slice(steps.findIndex(s => s.startsWith('Skip when')) + 1);
  for (const s of after) assert.match(s, /if: (steps\.gate\.outputs\.run != 'false'|always\(\) && steps\.report\.outcome != 'skipped')/, s.split('\n')[0]);
  assert.match(fb, /run != 'false'/, 'runs unless the gate said false (missing output = runs)');
  assert.match(verify, /if: github\.event_name == 'pull_request'[\s\S]*?scripts\/sonarjs\/setup\.sh[\s\S]*?scripts\/sonar-local\.mjs --base "\$\(git rev-parse HEAD\^1\)"/);
  for (const wf of [fb, verify]) {
    assert.ok(wf.includes('bash scripts/sonarjs/setup.sh'), 'one shared install and config');
    assert.ok(!wf.includes('eslint-plugin-sonarjs@'), 'no second inline copy of the rules');
  }
  assert.match(verify, /pull_request:/);
  assert.match(verify, /if: github\.event_name == 'pull_request'[\s\S]*?git rev-list --parents -n 1 HEAD[\s\S]*?::notice title=RIHLA_TESTED::base=\$base head=\$head merge=\$merge/);
  assert.match(verify, /branches:\n\s+- main/, 'verify still runs on main after every merge');
});

test('ci-usage: minutes as billed (each job rounded up), early stops counted', async () => {
  const {billedMinutes, summarize} = await import('../scripts/ci-usage.mjs');
  assert.equal(billedMinutes([{started_at: T('05:00:00'), completed_at: T('05:00:10')}, {started_at: T('05:00:00'), completed_at: T('05:02:30')}, {started_at: null, completed_at: null}]), 4);
  const s = summarize([{workflow: 'A', minutes: 1, skippedEarly: true}, {workflow: 'A', minutes: 2, skippedEarly: false}, {workflow: 'B', minutes: 3, skippedEarly: false}]);
  assert.deepEqual(s.byWorkflow.A, {runs: 2, skipped: 1, minutes: 3});
  assert.deepEqual(s.total, {runs: 3, minutes: 6});
});

test('#370 parity: SonarCloud reliability rules taken from unicorn are installed and gate the check', () => {
  for (const rule of ['unicorn/new-for-builtins', 'unicorn/no-array-callback-reference']) assert.ok(GATE_RULES.has(rule), rule);
  const config = read('scripts/sonarjs/eslint.config.mjs'), setup = read('scripts/sonarjs/setup.sh');
  assert.match(config, /'unicorn\/new-for-builtins': 'error', 'unicorn\/no-array-callback-reference': 'error'/);
  assert.ok(!GATE_RULES.has('unicorn/throw-new-error'), 'S7723 covers every built-in constructor, not Error only');
  assert.match(config, /plugins: \{sonarjs, unicorn, rihla\}/);
  assert.match(setup, /eslint-plugin-unicorn@60/);
});

test('#324: advisory S2259 approximation is reported in its own section and never gates', () => {
  assert.ok(ADVISORY_RULES.has('rihla/optional-then-direct'));
  assert.ok(!GATE_RULES.has('rihla/optional-then-direct'), 'advisory only, per review: a false positive cannot block a merge');
  const r = sonarCheck({...base, git: git(), eslint: lint(1, result([{ruleId: 'rihla/optional-then-direct', line: 2, message: 'm'}]))});
  assert.equal(r.ok, true);
  assert.equal(r.advisory.length, 1);
  assert.equal(r.other.length, 0);
  assert.match(sonarMarkdown(r), /⚠️ 1 تحذير موثوقية تقريبي .*لا يمنع الدمج/);
  const config = read('scripts/sonarjs/eslint.config.mjs'), setup = read('scripts/sonarjs/setup.sh');
  assert.match(config, /import rihla from '\.\/rihla-rules\.mjs';/);
  assert.match(config, /'rihla\/optional-then-direct': 'warn'/);
  assert.match(setup, /cp "\$\(dirname "\$0"\)\/rihla-rules\.mjs" "\$dir\/rihla-rules\.mjs"/);
  assert.match(setup, /node "\$\(dirname "\$0"\)\/check-rihla-rules\.mjs" "\$dir" >&2 \|\| echo "::warning::advisory S2259 rule self-check failed" >&2/, 'self-check on every install; stdout stays the CLI path');
});
