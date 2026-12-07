// CI (owner, 2026-12-07): fewer runs with the same assurance. Branch feedback stops only when an
// open pull request into main covers the push; the SonarJS check it ran now also runs in verify on
// every pull request; no false success from the SonarJS check (#90); merge only on a fresh main.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sonarCheck, sonarMarkdown, GATE_RULES, diagnostic} from '../scripts/sonar-local.mjs';
import {feedbackDecision} from '../scripts/feedback-gate.mjs';
import {mergeGate, REQUIRED} from '../scripts/merge-gate.mjs';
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
const pr = (over = {}) => ({number: 7, state: 'open', base: {ref: 'main'}, head: {ref: 'core/x', repo: {full_name: 'o/r'}}, ...over});
const answer = (body, status = 200) => async () => ({ok: status < 400, status, json: async () => body});
const ask = over => feedbackDecision({event: 'push', repo: 'o/r', branch: 'core/x', token: 't', ...over});

test('branch feedback: open pull request into main → skipped; no pull request → runs', async () => {
  assert.equal((await ask({fetcher: answer([pr()])})).run, false);
  assert.equal((await ask({fetcher: answer([])})).run, true, 'closed (no open PR) → runs');
  assert.equal((await ask({fetcher: answer([pr()])})).run, false, 'reopened = open again → skipped');
  assert.equal((await ask({fetcher: answer([pr({base: {ref: 'release'}})])})).run, true, 'into another base → runs');
  assert.equal((await ask({fetcher: answer([pr({head: {ref: 'core/x', repo: {full_name: 'fork/r'}}})])})).run, true, 'same branch name from a fork → runs');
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

// ── Merge gate: required checks on the current head, verify after main last moved ──
const T = iso => `2026-12-07T${iso}Z`;
const check = (name, conclusion = 'success', at = '05:00:00') => ({name, status: 'completed', conclusion, started_at: T(at)});
function gh({pull = {}, mainAt = '04:00:00', runs = REQUIRED.map(n => check(n))} = {}) {
  return async url => {
    let body = {check_runs: runs};
    if (url.includes('/pulls/')) body = {state: 'open', mergeable: true, base: {ref: 'main'}, head: {sha: 'a'.repeat(40)}, ...pull};
    else if (url.endsWith('/commits/main')) body = {sha: 'fedcba9876', commit: {committer: {date: T(mainAt)}}};
    return {ok: true, status: 200, json: async () => body};
  };
}
const gate = fetcher => mergeGate({repo: 'o/r', pr: 5, token: 't', fetcher});

test('merge gate: passes only when the required checks passed after main last moved', async () => {
  assert.equal((await gate(gh())).ok, true);
  const stale = await gate(gh({mainAt: '06:00:00'}));
  assert.equal(stale.ok, false);
  assert.match(stale.problems[0], /verify ran before main moved/);
  const failed = await gate(gh({runs: [check('verify', 'failure'), check('ownership'), check('SonarCloud Code Analysis')]}));
  assert.deepEqual(failed.problems, ['verify: failure']);
  const superseded = await gate(gh({runs: [...REQUIRED.map(n => check(n)), check('ownership', 'cancelled', '05:30:00')]}));
  assert.equal(superseded.ok, true, 'a cancelled duplicate does not hide the successful run');
  assert.match((await gate(gh({runs: [check('verify'), check('ownership')]}))).problems.join(), /SonarCloud Code Analysis: no finished run/);
  assert.match((await gate(gh({pull: {state: 'closed'}}))).problems.join(), /is closed/);
  assert.match((await gate(gh({pull: {base: {ref: 'dev'}}}))).problems.join(), /not main/);
  assert.match((await gate(gh({pull: {mergeable: false}}))).problems.join(), /conflicts/);
  assert.deepEqual((await mergeGate({repo: '../x', pr: 5, token: 't', fetcher: () => assert.fail('not asked')})).problems, ['invalid repository or pull request number']);
  assert.match((await gate(gh({pull: {head: {sha: '../../evil'}}}))).problems[0], /unexpected head commit/);
  const {clean} = await import('../scripts/merge-gate.mjs');
  assert.equal(clean('a\nb\r\u001b[31mc'), 'a b [31mc');
  const down = await gate(async () => ({ok: false, status: 502, json: async () => ({})}));
  assert.deepEqual([down.ok, /cannot read/.test(down.problems[0])], [false, true]);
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
  assert.match(verify, /branches:\n\s+- main/, 'verify still runs on main after every merge');
});

test('ci-usage: minutes as billed (each job rounded up), early stops counted', async () => {
  const {billedMinutes, summarize} = await import('../scripts/ci-usage.mjs');
  assert.equal(billedMinutes([{started_at: T('05:00:00'), completed_at: T('05:00:10')}, {started_at: T('05:00:00'), completed_at: T('05:02:30')}, {started_at: null, completed_at: null}]), 4);
  const s = summarize([{workflow: 'A', minutes: 1, skippedEarly: true}, {workflow: 'A', minutes: 2, skippedEarly: false}, {workflow: 'B', minutes: 3, skippedEarly: false}]);
  assert.deepEqual(s.byWorkflow.A, {runs: 2, skipped: 1, minutes: 3});
  assert.deepEqual(s.total, {runs: 3, minutes: 6});
});
