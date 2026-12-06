#!/usr/bin/env node
// Renders docs/RIHLA_SAFEGUARDS.json as the readable register docs/RIHLA_SAFEGUARDS_ar.md.
//   node scripts/safeguards-report.mjs          → rewrite the Markdown
//   node scripts/safeguards-report.mjs --check  → exit 1 if the Markdown is stale
// tests/safeguards-register.test.mjs checks the register against the code.
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = new URL('../', import.meta.url);
const JSON_PATH = new URL('docs/RIHLA_SAFEGUARDS.json', root);
const MD_PATH = new URL('docs/RIHLA_SAFEGUARDS_ar.md', root);

const DECIDED = {owner: 'قرار المالك', provisional: 'مؤقت · يحتاج قرارك', design: 'قاعدة أمان (مراجعة الدمج)'};
const cell = s => String(s ?? '—').replaceAll('|', '\\|').replaceAll('\n', ' ');
const decision = d => [DECIDED[d.by], d.date, d.ref].filter(Boolean).join(' · ');

export function render(register) {
  const entries = register.entries;
  const pending = entries.filter(e => e.decision.by === 'provisional');
  const gaps = entries.filter(e => e.gap);
  const out = [
    '# سجل القيود في رِحلة',
    '',
    '> مولَّد من `docs/RIHLA_SAFEGUARDS.json` عبر `node scripts/safeguards-report.mjs`. لا تعدّله يدويًا.',
    '',
    'كل قاعدة أمان، أو مدة احتفاظ، أو حد تشغيلي في التطبيق: ما هي، وقيمتها، ومن قررها، وأين تُطبَّق في الشيفرة.',
    'إن تغيّرت قاعدة في الشيفرة أو حُذفت دون تحديث هذا السجل يفشل الاختبار `tests/safeguards-register.test.mjs`، فلا يُدمج التغيير قبل مراجعته.',
    '',
    `**الإجمالي:** ${entries.length} قيدًا · قرارات المالك: ${entries.filter(e => e.decision.by === 'owner').length} · مؤقتة تحتاج قرارك: ${pending.length} · فجوات معروفة: ${gaps.length}`,
    '',
    '## تحتاج قرارك',
    '',
    pending.length ? '| القيد | القيمة الحالية | لماذا مؤقت | المرجع |\n|---|---|---|---|' : 'لا شيء.',
    ...pending.map(e => `| ${cell(e.rule)} | ${cell(e.value)} | ${cell(e.decision.why)} | ${cell(e.decision.ref)} |`),
    '',
    '## فجوات معروفة',
    '',
    gaps.length ? '| القيد | الفجوة |\n|---|---|' : 'لا شيء.',
    ...gaps.map(e => `| ${cell(e.rule)} | ${cell(e.gap)} |`),
    '',
  ];
  for (const area of [...new Set(entries.map(e => e.area))]) {
    out.push(`## ${area}`, '', '| المعرّف | القاعدة | القيمة | القرار | يُطبَّق في |', '|---|---|---|---|---|');
    for (const e of entries.filter(x => x.area === area)) {
      const files = [...new Set(e.evidence.map(v => `\`${v.file}\``))].join('<br>');
      out.push(`| \`${e.id}\` | ${cell(e.rule)} | ${cell(e.value)} | ${cell(decision(e.decision))} | ${files} |`);
    }
    out.push('');
  }
  out.push('## كيف يُحدَّث', '',
    '1. أي PR يضيف قيدًا أو يغيّر قيمته أو يحذفه يحدّث `docs/RIHLA_SAFEGUARDS.json`، ثم يشغّل `node scripts/safeguards-report.mjs`.',
    '2. القيمة التي يختارها الفريق تُسجَّل `provisional` مع السبب، فتظهر في «تحتاج قرارك» حتى يقرر المالك.',
    '3. عند قرار المالك تصبح `owner` مع التاريخ والمرجع.',
    '4. المراجِع لا يدمج PR يكسر اختبار السجل قبل أن يوضح التغيير في القيد.', '');
  return out.join('\n');
}

export const load = () => JSON.parse(readFileSync(JSON_PATH, 'utf8'));
export const current = () => readFileSync(MD_PATH, 'utf8');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const md = render(load());
  if (process.argv.includes('--check')) {
    let stale = true;
    try { stale = current() !== md; } catch { /* missing counts as stale */ }
    if (stale) { console.error('docs/RIHLA_SAFEGUARDS_ar.md is stale: run node scripts/safeguards-report.mjs'); process.exit(1); }
  } else writeFileSync(MD_PATH, md);
}
