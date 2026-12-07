#!/usr/bin/env node
// Branch feedback report: what the merge gate will see, before a PR exists.
// Run from a checkout where HEAD is the branch merged with the base (CI does
// this; locally: `git merge --no-commit origin/main`). Writes Markdown to stdout.
//   node scripts/branch-report.mjs --base <sha> --head <sha> --branch <name>
// Steps: merge conflicts (from env), npm test (TAP parsed), contract check,
// SonarJS rules on changed JS files (gate-relevant bug/security rules first).
import {spawnSync} from 'node:child_process';
import {dirname, join} from 'node:path';
import {sonarCheck, sonarMarkdown, localTools} from './sonar-local.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc), []));
// npm is run through the current Node binary with an absolute CLI path (no PATH lookup).
const npmCli = process.env.NPM_CLI_JS || join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
const run = (cmd, argv, opts = {}) => spawnSync(cmd, argv, {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts});
const lines = [];
const out = s => lines.push(s);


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

// SonarJS on changed lines: the shared check (also run by verify on pull requests). It runs on the
// tree checked out here, the branch merged with main, so lines are counted on that tree: main
// against the local merge (HEAD), not against the branch head before the merge.
function sonarSection() {
  const r = sonarCheck({base: args.base, head: 'HEAD', ...localTools()});
  out(sonarMarkdown(r));
  return r.ok;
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
