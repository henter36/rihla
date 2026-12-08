#!/usr/bin/env node
// Local SonarJS rules on the lines a branch changed — the same check in branch feedback and in
// verify on pull requests. Never a false success (#90): a missing tool, a crash, unreadable output,
// a file that could not be parsed or was not scanned, or a failed git diff all fail the check.
//   node scripts/sonar-local.mjs --base <sha> --head <sha>
//   env: SONAR_ESLINT_JS (path to eslint/bin/eslint.js), SONAR_ESLINT_CONFIG
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';

// Rules whose findings fail Reliability/Security ratings on SonarCloud.
// Reported in their own section and never gating (#324): approximations that may be wrong.
export const ADVISORY_RULES = new Set(['rihla/optional-then-direct']);
export const GATE_RULES = new Set(['sonarjs/reduce-initial-value', 'sonarjs/no-alphabetical-sort', 'sonarjs/no-array-delete', 'sonarjs/no-in-misuse', 'sonarjs/no-misleading-array-reverse', 'sonarjs/no-incorrect-string-concat', 'sonarjs/no-try-promise', 'sonarjs/no-for-in-iterable', 'sonarjs/void-use', 'sonarjs/argument-type', 'sonarjs/operation-returning-nan', 'sonarjs/no-associative-arrays', 'sonarjs/no-unthrown-error', 'sonarjs/no-ignored-return', 'sonarjs/non-existent-operator', 'sonarjs/no-same-argument-assert', 'sonarjs/no-inverted-boolean-check', 'sonarjs/no-unenclosed-multiline-block', 'sonarjs/no-os-command-from-path', 'sonarjs/slow-regex', 'sonarjs/no-ignored-exceptions', 'sonarjs/no-misused-promises', 'sonarjs/no-identical-expressions', 'sonarjs/no-all-duplicated-branches', 'sonarjs/no-element-overwrite', 'sonarjs/no-use-of-empty-return-value', 'sonarjs/no-collection-size-mischeck', 'sonarjs/no-redundant-assignments', 'sonarjs/no-gratuitous-expressions',
  // From unicorn, reported by SonarCloud as reliability (#370, #90): S7723 new-for-builtins, S7727.
  'unicorn/new-for-builtins', 'unicorn/no-array-callback-reference']);
const JS = /\.(m?js|cjs)$/;
const run = (cmd, argv, opts = {}) => spawnSync(cmd, argv, {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts});

// A short diagnostic without absolute paths of the runner.
export function diagnostic(text, roots = []) {
  let s = String(text ?? '');
  for (const r of roots.filter(Boolean)) s = s.split(r).join('…');
  const line = s.split('\n').map(l => l.trim()).filter(Boolean).slice(0, 3).join(' ⏎ ');
  return line.slice(0, 300) || 'لا تفاصيل';
}

function changedLines(git, range, file) {
  const r = git(['diff', '-U0', range, '--', file]);
  if (r.status !== 0) return null;
  const lines = new Set();
  for (const m of r.stdout.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(m[1]), count = m[2] === undefined ? 1 : Number(m[2]);
    for (let i = 0; i < count; i++) lines.add(start + i);
  }
  return lines;
}

const failed = (error, detail) => ({ok: false, error, detail, gate: [], other: [], files: []});

// Pure enough to test: git and eslint are injected; cwd strips paths from file names.
export function sonarCheck({base, head, cwd = process.cwd(), eslintJs, config, git, eslint, exists = existsSync, roots = []}) {
  const range = `${base}...${head}`;
  const names = git(['diff', '--name-only', '--diff-filter=AMR', range]);
  if (names.status !== 0 || names.error) return failed('GIT_DIFF_FAILED', diagnostic(names.stderr ?? names.error?.message, roots));
  const files = names.stdout.split('\n').filter(f => JS.test(f));
  if (!files.length) return {ok: true, error: null, gate: [], other: [], files};
  if (!eslintJs || !config || !exists(eslintJs) || !exists(config)) return failed('TOOL_MISSING', 'أداة SonarJS غير مثبتة أو ملف الإعداد غير موجود.');
  const r = eslint(['-c', config, '--no-config-lookup', '-f', 'json', ...files]);
  if (r.error) return failed('SPAWN_FAILED', diagnostic(r.error.message, roots));
  if (r.status !== 0 && r.status !== 1) return failed('ESLINT_ERROR', `exit ${r.status}: ${diagnostic(r.stderr || r.stdout, roots)}`);
  let results;
  try {
    results = JSON.parse(r.stdout);
    if (!Array.isArray(results)) throw new TypeError('not an array');
  } catch {
    return failed('JSON_INVALID', diagnostic(r.stderr || r.stdout, roots));
  }
  const rel = p => String(p).replace(cwd + '/', '');
  const scanned = new Set(results.map(f => rel(f.filePath)));
  const missing = files.filter(f => !scanned.has(f));
  if (missing.length) return {...failed('FILES_NOT_SCANNED', missing.slice(0, 10).join(', ')), files};
  const parse = results.flatMap(f => f.messages.filter(m => m.fatal || !m.ruleId).map(m => `${rel(f.filePath)}:${m.line ?? '?'} ${diagnostic(m.message, roots)}`));
  if (parse.length) return {...failed('PARSE_ERROR', parse.slice(0, 5).join(' · ')), files};
  const touched = new Map();
  for (const f of files) {
    const lines = changedLines(git, range, f);
    if (!lines) return {...failed('GIT_DIFF_FAILED', f), files};
    touched.set(f, lines);
  }
  // Like SonarCloud's "new code": only findings on lines this branch added or changed.
  const findings = results.flatMap(f => f.messages.map(m => ({file: rel(f.filePath), line: m.line, rule: m.ruleId, msg: m.message})))
    .filter(f => touched.get(f.file)?.has(f.line));
  const gate = findings.filter(f => GATE_RULES.has(f.rule)), advisory = findings.filter(f => ADVISORY_RULES.has(f.rule));
  const other = findings.filter(f => !GATE_RULES.has(f.rule) && !ADVISORY_RULES.has(f.rule));
  return {ok: gate.length === 0, error: null, gate, advisory, other, files};
}

const REASON = {
  GIT_DIFF_FAILED: 'تعذر حساب الملفات المتغيرة من Git',
  TOOL_MISSING: 'أداة الفحص غير متاحة',
  SPAWN_FAILED: 'تعذر تشغيل أداة الفحص',
  ESLINT_ERROR: 'أداة الفحص توقفت بخطأ تشغيل أو إعداد',
  JSON_INVALID: 'نتيجة الفحص غير قابلة للقراءة',
  PARSE_ERROR: 'تعذر تحليل ملف',
  FILES_NOT_SCANNED: 'ملفات متغيرة لم تُفحص',
};
export function sonarMarkdown(r) {
  const out = ['### قواعد SonarJS على الأسطر المتغيرة'];
  if (r.error) {
    out.push(`❌ ${REASON[r.error] ?? r.error}: \`${r.detail}\``, 'لا يُعد الفحص ناجحًا حتى يعمل كاملًا (#90).');
    return out.join('\n');
  }
  if (!r.files.length) return [...out, 'لا ملفات JavaScript متغيرة.'].join('\n');
  out.push(`${r.gate.length ? '❌' : '✅'} ${r.gate.length} ملاحظة موثوقية/أمان (تُسقط فحص SonarCloud) · ${r.other.length} ملاحظة صيانة (قد تخفض تقييم الصيانة على الشيفرة الجديدة).`);
  for (const f of r.gate.slice(0, 25)) out.push(`- \`${f.file}:${f.line}\` ${f.rule.replace('sonarjs/', '')} — ${f.msg}`);
  if (r.advisory?.length) {
    out.push(`⚠️ ${r.advisory.length} تحذير موثوقية تقريبي (قد يعدّه SonarCloud S2259؛ لا يمنع الدمج):`);
    for (const f of r.advisory.slice(0, 15)) out.push(`- \`${f.file}:${f.line}\` ${f.msg}`);
  }
  if (r.other.length) {
    const byRule = r.other.reduce((acc, f) => ({...acc, [f.rule]: (acc[f.rule] ?? 0) + 1}), {});
    out.push('<details><summary>ملاحظات الصيانة حسب القاعدة</summary>\n');
    for (const [rule, n] of Object.entries(byRule).sort((a, b) => b[1] - a[1])) out.push(`- ${rule.replace('sonarjs/', '')}: ${n}`);
    for (const f of r.other.slice(0, 30)) out.push(`- \`${f.file}:${f.line}\` ${f.rule.replace('sonarjs/', '')}`);
    out.push('\n</details>');
  }
  return out.join('\n');
}

// Real git and eslint, both by absolute path (no PATH lookup).
export function localTools(env = process.env) {
  const gitBin = env.GIT_BIN || '/usr/bin/git';
  return {
    git: argv => run(gitBin, argv),
    eslint: argv => run(process.execPath, [env.SONAR_ESLINT_JS, ...argv]),
    eslintJs: env.SONAR_ESLINT_JS, config: env.SONAR_ESLINT_CONFIG,
    roots: [process.cwd() + '/', env.RUNNER_TEMP, env.HOME].filter(Boolean),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc), []));
  if (!args.base || !args.head) { console.error('usage: sonar-local.mjs --base <sha> --head <sha>'); process.exit(2); }
  const r = sonarCheck({base: args.base, head: args.head, ...localTools()});
  console.log(sonarMarkdown(r));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const {appendFileSync} = await import('node:fs');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, sonarMarkdown(r) + '\n');
  }
  process.exit(r.ok ? 0 : 1);
}
