# تشغيل CAL‑03 من صفحة المسافر

**المشغّل هو المالك على جهازه.** يخص هذا الدليل [قرار المحاولة الواحدة](https://github.com/henter36/rihla/issues/603#issuecomment-7939766649) فقط. قبل أي تشغيل حي تحقّق من دمج [#817](https://github.com/henter36/rihla/pull/817) ومراجعة Claude للدليل ونجاح المحاكاة على الجهاز نفسه وبقاء القرار صالحًا وغير مستهلك. توقّف عند الشك في محاولة سابقة، حتى على جهاز آخر. لا تستخدم Sol‑02 أو الإنتاج. تقدير 7 دولارات يشمل البحث وقد تتجاوزه الفاتورة.

## 1. تجهيز نسخة موثوقة دون مفتاح

استخدم Bash على Linux بواجهة رسومية وChrome محلي، مع Node 22.23.5. في Windows يلزم نظام يدعم صلاحيات POSIX ومتصفح Linux رسومي داخل البيئة نفسها، مثل WSL2 مع WSLg. لم نختبر جهاز المالك. احفظ الملفات في نظام Linux الخاص بالمستخدم خارج المجلدات المشتركة والمزامنة. لا تستخدم حساب root. نفّذ المقاطع بالترتيب في طرفية خاصة من جذر نسخة نظيفة من مستودع رِحلة. توقّف عند أي خطأ. لا تستخدم جلسة تسجيل أو تتبع للأوامر.

```bash
set +x
set -euo pipefail
test "$(id -u)" -ne 0
umask 077
unset OPENAI_API_KEY RIHLA_WHOLE_SOL_LIVE_WEB RIHLA_CAL03_WEB RIHLA_REFERENCE_PILOT
export EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1
git fetch origin main
test -z "$(git status --porcelain)"
git switch --detach origin/main
test -z "$(git status --porcelain)"
export CAL03_REV="$(git rev-parse HEAD)"
printf '%s\n' "$CAL03_REV"
git grep -nE 'req\.setSocketKeepAlive\(true, *30000\)' HEAD -- server/providers.mjs
test "$(node -v)" = v22.23.5
export CHROME_BIN="$(command -v google-chrome)"
test -x "$CHROME_BIN"
export CAL03_WORK="$(mktemp -d "$HOME/rihla-web.XXXXXXXX")"
npm --prefix core ci
npm run build
npm --prefix mobile ci
npm --prefix mobile install --no-save --legacy-peer-deps react-dom@19.3.0 react-native-web playwright-core
export_cal03_web() (
  cd mobile
  EXPO_PUBLIC_RIHLA_APP_MODE="$1" EXPO_PUBLIC_RIHLA_API_BASE=https://example.invalid \
    ./node_modules/.bin/expo export --clear --platform web --output-dir "$2"
)
export_cal03_web traveler-live-rehearsal "$CAL03_WORK/rehearsal"
export_cal03_web traveler-live-calibration "$CAL03_WORK/live"
node mobile/scripts/launch-traveler-calibration.mjs --simulate "$CAL03_WORK/rehearsal"
```

إذا كان Chrome في مسار آخر فحدّد مساره المطلق الموثوق في `CHROME_BIN`. تأكد أن تفعيل إبقاء الاتصال يخص `calibrationPost` تحديدًا. احتفظ برقم النسخة ومسار `CAL03_WORK` خارج مجلد بيانات المحاولة. التصدير يستلم جلسة حساسة، فلا تقبل حزمة من طرف آخر. يفتح المشغّل صفحة محلية على `127.0.0.1:8788` ويسلّم اعتماد الجلسة مرة واحدة. إذا ظهر طلب خادم أو رمز أو غاب شريط المحاكاة فأغلق النافذة.

## 2. اختبار المسار قبل الصرف

1. من «إلى أين؟» أدخل **مدريد وإشبيلية** ثم اختر «تاريخ أو تاريخان». حدّد 22–25 يناير 2027، والانطلاق من الرياض، وبالغين دون أطفال.
2. اختر «أعدّ رحلتي» ثم «تفاصيل إضافية» و«أضف موعدًا ثابتًا». أدخل الاسم **موعد محمي — معايرة** والمكان **متحف برادو**، اليوم الثاني 23 يناير، الساعة 15:00 لمدة 60 دقيقة. اختر إسبانيا وتوقيت Madrid. اترك المبيت والطيران والاهتمامات دون إدخال.
3. تأكد من ظهور «محاكاة فقط» قبل «اقترح البرنامج». اضغط مرة واحدة، راجع خطة الأيام الأربعة، وافق على الحفظ للتخطيط واحفظ. افتحها من «رحلاتي» وغيّر وقت الزيارة المرنة في اليوم الثاني من 10 إلى 12. أعد فتحها وتحقق أن الموعد بقي 15–16.
4. أغلق نافذة المحاكاة بعد النجاح. يُحذف مخزن المحاكاة المؤقت. عند أي إخفاق توقّف وسجّل الخطوة في [#603](https://github.com/henter36/rihla/issues/603) دون أسرار.

## 3. الإعدادات الخاصة بعد نجاح المحاكاة

استخدم مجلدًا ثابتًا واحدًا على الجهاز نفسه. لا تحذف أو تنقل أو تستبدل مجلدًا موجودًا. إذا كان موجودًا انتقل إلى الاستعادة. لا تضع ملفات أخرى داخله. استخدم مدير أسرار محليًا لتمرير `OPENAI_API_KEY` إلى طرفية المشغّل فقط بعد البناء. لا تضعه في أمر أو عنوان أو متغير عام أو ملف داخل المستودع.

```bash
export RIHLA_CAL03_WEB=MAD-SEV-CAL-03-20270122
export RIHLA_WHOLE_PILOT_RUN="$RIHLA_CAL03_WEB"
export RIHLA_PLAN_MODEL=gpt-6.2-sol
export RIHLA_REFERENCE_PILOT=1 RIHLA_REFERENCE_PILOT_DURABLE_TRIPS=1
export RIHLA_OPENAI_DAILY_LIMIT=1
export RIHLA_REFERENCE_PILOT_DIR="$(realpath "$HOME")/.rihla-cal03-20270122"
export RIHLA_USAGE_DB="$RIHLA_REFERENCE_PILOT_DIR/CAL03.usage.sqlite"
unset RIHLA_WHOLE_SOL_LIVE_WEB
export RIHLA_OPENAI_RATES_JSON='{"gpt-6.2-sol":{"inputUsdPerMillion":2,"cachedUsdPerMillion":0.1,"outputUsdPerMillion":10,"searchUsdPerCall":0.01}}'
```

هذه أسعار Standard للسياق القصير بالدولار في 22 ديسمبر 2026. راجع [النموذج](https://developers.openai.com/api/docs/models/gpt-6.2-sol) و[سعر البحث](https://developers.openai.com/api/docs/pricing) وحسابك قبل الصرف. عند تجاوز 272 ألف رمز دخل تصبح أسعار الدخل وقراءة الذاكرة والخرج 4 و0.20 و15 لكل مليون على الترتيب للطلب كاملًا. التقرير يحسب معدلًا ثابتًا ولا يفصل كتابة الذاكرة أو يبدّل الشريحة تلقائيًا. راجع الفاتورة عند الاختلاف ولا تستبدل المجهول بصفر. حد المحاولة الواحدة يقيّد عدد الطلبات ولا يضمن مبلغًا أقصى.

## 4. سجل القرار قبل التشغيل مباشرة

**للمالك فقط بعد تحقق الشروط أعلاه.** لا يُنشئ هذا المقطع طلب شبكة. يكتب إيصالًا خاصًا لمدة ساعة ويربط مرجعه بالقرار من خلال `decisionURL`. التحقق من سلطة القرار وعدم استعماله سابقًا مسؤولية المشغّل، فالخادم يتحقق من حقول الإيصال المحلية ولا يقرأ GitHub. لا تكرّر هذا المقطع عند الفشل أو انتهاء الصلاحية.

```bash
test "$(git rev-parse HEAD)" = "$CAL03_REV"
test -z "$(git status --porcelain)"
test -n "${OPENAI_API_KEY:-}"
node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {wholePilotPreflight} from './server/reference-whole-pilot-runner.mjs';
import {calibrationApproval} from './server/reference-whole-pilot-approval.mjs';
import {CALIBRATION_ID,CALIBRATION_RUN} from './server/reference-whole-pilot-selection.mjs';
const e=process.env, p=wholePilotPreflight(e), dir=e.RIHLA_REFERENCE_PILOT_DIR;
assert.equal(CALIBRATION_RUN,'MAD-SEV-CAL-03-20270122');
assert.equal(CALIBRATION_ID,'33333333-3333-4333-8333-333333333333');
assert.equal(p.approvedRunId,CALIBRATION_RUN);
assert.equal(e.RIHLA_CAL03_WEB,CALIBRATION_RUN);
assert.equal(e.RIHLA_OPENAI_DAILY_LIMIT,'1');
assert.equal(e.RIHLA_REFERENCE_PILOT_DURABLE_TRIPS,'1');
assert.ok(p.configuration.explicitEnablement && p.configuration.keyConfigured);
assert.equal(p.plan.model,'gpt-6.2-sol');
assert.equal(p.plan.settings.timeoutMs,420000);
assert.equal(p.plan.settings.max_tool_calls,16);
assert.equal(p.plan.settings.max_output_tokens,24000);
assert.equal(p.plan.settings.reasoning.effort,'medium');
assert.equal(p.networkExecuted,false);
assert.ok(p.configuration.rates);
assert.match(p.requestFingerprint,/^[a-f0-9]{64}$/);
assert.equal(e.RIHLA_USAGE_DB,join(dir,'CAL03.usage.sqlite'));
mkdirSync(dir,{mode:0o700,recursive:false});
const approvedAt=Date.now();
const receipt={
 version:1,scope:'cal03_one_paid_web_search_plan',runId:CALIBRATION_RUN,
 requestId:CALIBRATION_ID,model:p.plan.model,requestFingerprint:p.requestFingerprint,
 timeoutMs:p.plan.settings.timeoutMs,attempts:1,usageDatabase:e.RIHLA_USAGE_DB,
 approvedAt,expiresAt:approvedAt+3600000,
 decisionRef:'CAL03_Sentinel_'+randomBytes(16).toString('hex'),
 decisionURL:'https://github.com/henter36/rihla/issues/603#issuecomment-7939766649',
 revision:e.CAL03_REV
};
writeFileSync(join(dir,CALIBRATION_RUN+'.approval.json'),JSON.stringify(receipt),
 {flag:'wx',mode:0o600,flush:true});
assert.ok(calibrationApproval(e,p,globalThis.fetch));
console.log('CAL-03',e.CAL03_REV,new Date(receipt.expiresAt).toISOString());
NODE
```

## 5. فتح الصفحة وتشغيل المحاولة

امنع نوم الجهاز عشر دقائق وأبقِ الشبكة مستقرة. بعد التحقق من النسخة والإيصال افتح التصدير الحي الموثوق.

```bash
node mobile/scripts/launch-traveler-calibration.mjs --live "$CAL03_WORK/live"
```

كرّر **الإدخال فقط** كما في المحاكاة. لا تضغط إذا غاب تحذير «طلب مدفوع واحد» أو ظهر طلب سابق. يضغط المالك بنفسه «اقترح البرنامج» **مرة واحدة فقط**. لا تحدّث الصفحة أو تغلقها أثناء الانتظار. المهلة 420 ثانية. إذا ظهرت الخطة راجعها واحفظها ثم افتحها من «رحلاتي» واختبر نشاطًا مرنًا دون تغيير برادو. الأنشطة الحية قد تختلف عن المحاكاة. إذا كانت الخطة للقراءة فقط سجّل السبب دون حفظ.

## 6. الاستعادة والقياس

- عند فقد الرد استخدم «استرجع الطلب السابق دون بحث جديد» أو «تحقق من الحفظ». لا تعاود الاقتراح ولو انتهت المهلة أو فشل العرض. وجود ملف المطالبة يعني أن المحاولة محجوزة، وقد يُحتسب الطلب حتى إن لم يصل الرد.
- التحديث ينهي جلسة العرض. أعد فتح المشغّل بالأمر نفسه في القسم 5 من النسخة نفسها وبالإعدادات الأصلية والمجلد نفسه. عند فتح طرفية أخرى أعد تحديد مسار التصدير وChrome وإعدادات القسم 3 مع المفتاح محليًا. **لا تنشئ إيصالًا جديدًا**. بعد انتهاء الإذن ومع وجود مطالبة ونتيجة متطابقتين افتح «رحلاتي» وتأكد من «قراءة فقط». إذا رُفض الفتح أو غاب التقرير فتوقّف واطلب مراجعة السجل، ولا تنقل الملفات أو تعدّلها.
- بعد إغلاق المشغّل اطبع الحقول المحدودة التالية محليًا. لا ترفع التقرير الكامل أو المفتاح أو رموز الجلسة.

```bash
node --input-type=module <<'NODE'
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const e=process.env;
const r=JSON.parse(readFileSync(join(e.RIHLA_REFERENCE_PILOT_DIR,e.RIHLA_CAL03_WEB+'.json'),'utf8'));
const {status,elapsedMs,usage,searchObserved,diagnostics,transportDiagnostic}=r;
console.log({status,elapsedMs,usage,searchObserved,completed:diagnostics?.completedSearchCalls,
 outcome:transportDiagnostic?.outcome});
NODE
unset OPENAI_API_KEY
```

سجّل في #603 رقم النسخة، وزمن الرد، وعمليات البحث الظاهرة والمكتملة، والرموز والتقدير بالدولار إن توفّر، ونتائج العرض والحفظ وإعادة الفتح والتعديل وثبات الموعد. ميّز الاستجابة غير المحسومة عن الفشل المؤكد. لا إعادة تلقائية أو يدوية.
