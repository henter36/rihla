#!/usr/bin/env node
// Branch feedback report: what the merge gate will see, before a PR exists.
// Run from a checkout where HEAD is the branch merged with the base (CI does
// this; locally: `git merge --no-commit origin/main`). Writes Markdown to stdout.
//   node scripts/branch-report.mjs --base <sha> --head <sha> --branch <name>
// Steps: merge conflicts (from env), npm test (TAP parsed), contract check,
// SonarJS rules on changed JS files (gate-relevant bug/security rules first).
import {spawnSync} from 'node:child_process';
import {dirname, join} from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc), []));
const git = process.env.GIT_BIN || '/usr/bin/git';
// npm is run through the current Node binary with an absolute CLI path (no PATH lookup).
const npmCli = process.env.NPM_CLI_JS || join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
const run = (cmd, argv, opts = {}) => spawnSync(cmd, argv, {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts});
const lines = [];
const out = s => lines.push(s);

// Rules whose findings fail Reliability/Security ratings on SonarCloud.
const GATE_RULES = new Set(['sonarjs/reduce-initial-value', 'sonarjs/no-alphabetical-sort', 'sonarjs/no-array-delete', 'sonarjs/no-in-misuse', 'sonarjs/no-misleading-array-reverse', 'sonarjs/no-incorrect-string-concat', 'sonarjs/no-try-promise', 'sonarjs/no-for-in-iterable', 'sonarjs/void-use', 'sonarjs/argument-type', 'sonarjs/operation-returning-nan', 'sonarjs/no-associative-arrays', 'sonarjs/no-unthrown-error', 'sonarjs/no-ignored-return', 'sonarjs/non-existent-operator', 'sonarjs/no-same-argument-assert', 'sonarjs/no-inverted-boolean-check', 'sonarjs/no-unenclosed-multiline-block', 'sonarjs/no-os-command-from-path', 'sonarjs/slow-regex', 'sonarjs/no-ignored-exceptions', 'sonarjs/no-misused-promises', 'sonarjs/no-identical-expressions', 'sonarjs/no-all-duplicated-branches', 'sonarjs/no-element-overwrite', 'sonarjs/no-use-of-empty-return-value', 'sonarjs/no-collection-size-mischeck', 'sonarjs/no-redundant-assignments', 'sonarjs/no-gratuitous-expressions']);

function testSection() {
  const r = run(process.execPath, [npmCli, 'test'], {env: {...process.env, NO_COLOR: '1'}});
  const text = r.stdout + r.stderr;
  const failed = [...text.matchAll(/^not ok \d+ - (.+)$/gm)].map(m => m[1]);
  const totals = [...text.matchAll(/^# (tests|pass|fail) (\d+)$/gm)].reduce((acc, m) => ({...acc, [m[1]]: (acc[m[1]] ?? 0) + Number(m[2])}), {});
  out(`### الاختبارات: ${r.status === 0 ? '✅ ناجحة' : '❌ فاشلة'}`);
  const failText = totals.fail ? '، ' + totals.fail + ' فاشلة' : '';
  out(`${totals.pass ?? 0} ناجحة من ${totals.tests ?? 0}${failText}.`);
  if (failed.length) {
    out('');
    for (const name of failed.slice(0, 20)) {
      const idx = text.indexOf(`not ok`, text.indexOf(name) - 20);
      const detail = text.slice(idx, idx + 1200).split('\n').filter(l => /error|expected|actual|message|Error/.test(l)).slice(0, 4).map(l => l.trim()).join(' | ');
      const suffix = detail ? ' — ' + detail.slice(0, 300) : '';
      out(`- \`${name}\`${suffix}`);
    }
  }
  return r.status === 0;
}

function contractSection() {
  const r = run(process.execPath, ['scripts/check-contract.mjs']);
  out(`### العقد: ${r.status === 0 ? '✅' : '❌'}`);
  out('`' + (r.stdout + r.stderr).trim().split('\n').filter(l => !l.startsWith('(') && !/Experimental/.test(l)).slice(-6).join(' ⏎ ').slice(0, 900) + '`');
  return r.status === 0;
}

function changedLines(files) {
  const map = new Map();
  for (const file of files) {
    const diff = run(git, ['diff', '-U0', `${args.base}...${args.head}`, '--', file]).stdout;
    const lines = new Set();
    for (const m of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      for (let i = 0; i < count; i++) lines.add(start + i);
    }
    map.set(file, lines);
  }
  return map;
}

function sonarSection() {
  const changed = run(git, ['diff', '--name-only', '--diff-filter=AM', `${args.base}...${args.head}`]).stdout.split('\n').filter(f => /\.(m?js|cjs)$/.test(f));
  out('### قواعد SonarJS على الأسطر المتغيرة');
  if (!changed.length) { out('لا ملفات JavaScript متغيرة.'); return true; }
  const eslint = process.env.SONAR_ESLINT_BIN;
  const config = process.env.SONAR_ESLINT_CONFIG;
  if (!eslint || !config) { out('لم يُشغَّل: أداة الفحص غير مثبتة في هذه البيئة.'); return true; }
  const r = run(eslint, ['-c', config, '--no-config-lookup', '-f', 'json', ...changed]);
  let results = [];
  try {
    results = JSON.parse(r.stdout);
  } catch {
    const reason = (r.stderr || r.stdout || '').split('\n').find(l => /Error|Cannot|Oops/.test(l)) ?? 'سبب غير معروف';
    out('تعذر تشغيل الفحص: `' + reason.trim().slice(0, 200) + '`');
    return false;
  }
  // Like SonarCloud's "new code": only findings on lines this branch added or changed.
  const touched = changedLines(changed);
  const findings = results
    .flatMap(f => f.messages.map(m => ({file: f.filePath.replace(process.cwd() + '/', ''), line: m.line, rule: m.ruleId ?? 'parse-error', msg: m.message})))
    .filter(f => f.rule === 'parse-error' || touched.get(f.file)?.has(f.line));
  const gate = findings.filter(f => GATE_RULES.has(f.rule));
  const other = findings.filter(f => !GATE_RULES.has(f.rule));
  out(`${gate.length ? '❌' : '✅'} ${gate.length} ملاحظة موثوقية/أمان (تُسقط فحص SonarCloud) · ${other.length} ملاحظة صيانة (قد تخفض تقييم الصيانة على الشيفرة الجديدة).`);
  for (const f of gate.slice(0, 25)) out(`- \`${f.file}:${f.line}\` ${f.rule.replace('sonarjs/', '')} — ${f.msg}`);
  if (other.length) {
    const byRule = other.reduce((acc, f) => ({...acc, [f.rule]: (acc[f.rule] ?? 0) + 1}), {});
    out('<details><summary>ملاحظات الصيانة حسب القاعدة</summary>\n');
    for (const [rule, n] of Object.entries(byRule).sort((a, b) => b[1] - a[1])) out(`- ${rule.replace('sonarjs/', '')}: ${n}`);
    for (const f of other.slice(0, 30)) out(`- \`${f.file}:${f.line}\` ${f.rule.replace('sonarjs/', '')}`);
    out('\n</details>');
  }
  return gate.length === 0;
}

out(`## تقرير الفرع \`${args.branch}\` مدموجًا فوق \`main\``);
out(`HEAD ${String(args.head).slice(0, 7)} · main ${String(args.base).slice(0, 7)}`);
if (process.env.MERGE_CONFLICTS) {
  const files = process.env.MERGE_CONFLICTS.split(/\s+/).filter(Boolean).map(f => '- `' + f + '`').join('\n');
  out(`### ❌ تعارض دمج مع main\n${files}\nأعد بناء الفرع فوق main قبل أي شيء آخر.`);
  console.log(lines.join('\n'));
  process.exit(1);
}
const ok = [testSection(), contractSection(), sonarSection()].every(Boolean);
out('');
out(ok ? '**النتيجة: جاهز لفتح PR من جهة الاختبارات والعقد وقواعد Sonar المحلية.**' : '**النتيجة: غير جاهز — عالج البنود المعلّمة ❌ أعلاه.**');
out('<sub>تقرير آلي من scripts/branch-report.mjs. نتيجة SonarCloud النهائية تظهر على الـPR؛ هذا الفحص المحلي يغطي القواعد التي أسقطت الفحص سابقًا.</sub>');
console.log(lines.join('\n'));
process.exit(ok ? 0 : 1);
