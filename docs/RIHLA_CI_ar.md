# رِحلة | الاختبارات والبناء والنسخ الاحتياطي (#20)
 
## حالة التفعيل
- سير `.github/workflows/verify.yml` يستهدف الفروع وطلبات الدمج، بصلاحية قراءة فقط، دون مفاتيح مزودين أو نشر أو حجز. لا يستخدم أسرار إنتاج أو يرفع نسخ Git إلى artifacts.
- Node 22 LTS (آخر إصدار فرعي متاح في السلسلة)، وملفا قفل npm إلزاميان. يرفض السير غيابهما بدل البناء بتبعيات غير مثبتة. إجراءات checkout وsetup-node مقيدة ببصمات commits. تثبيت التبعيات يحتاج الوصول إلى سجل npm. لا تدّعِ بناءً قابلًا للتكرار حتى تضاف الأقفال ويجتاز CI.
- تصدير Expo لـ iOS وAndroid يختبر حزم JavaScript والأصول فقط، لا بناء IPA/APK ولا جهازًا حقيقيًا.
- اختبار فشل اصطناعي مؤقت يتحقق من أن runner يعيد حالة غير صفرية، دون تخريب الشفرة. إثبات فشل سير CI فعلي على فرع اختبار مستقل يبقى جزءًا من قبول #20.
 
## إنشاء الأقفال مرة واحدة
من جهاز تطوير مخول، بعد مراجعة git status:
 
```bash
cd ~/Downloads/rihla
git status --short
git pull --ff-only origin feature/research-to-itinerary
npm --prefix core install --package-lock-only --ignore-scripts --no-audit --no-fund
npm --prefix mobile install --package-lock-only --ignore-scripts --no-audit --no-fund
npm --prefix core ci --no-audit --no-fund
npm --prefix mobile ci --no-audit --no-fund
npm test
git add core/package-lock.json mobile/package-lock.json
git diff --cached --stat
```
راجع الملفات المثبتة، وتحقق من الفرع قبل commit/push. لا تضف .env أو نتائج البحث أو قواعد البيانات. إذا فشل أمر توقف وعالج السبب؛ لا تستخدم force أو --legacy-peer-deps كحل تلقائي. عند نجاح الاختبار ومراجعة التغيير:
 
```bash
git commit -m "Lock core and mobile dependencies"
git push origin feature/research-to-itinerary
```
 
ثم راجع [Actions](https://github.com/henter36/rihla/actions) والنتائج على نفس SHA. لا تغلق #20 ولا تدمج main حتى التحقق. لا تفعل حماية الفرع أو تغيّر إعدادات الفوترة دون موافقة.
 
## نسخة احتياطية فعلية تشمل أحدث المراجع
بعد التأكد من عدم وجود تغييرات غير ملتزم بها:
 
```bash
git fetch origin --tags
bash scripts/backup.sh "$HOME/RIHLA-backups"
```
 
احتفظ بالملف وملف .sha256 معًا في موقع خاص خارج المستودع. شغّل `bash scripts/verify-backup.sh /actual/path/rihla-....bundle` للتحقق من البصمة واستعادة mirror مؤقتة وفحص git fsck ومطابقة المراجع. يشمل النسخ الفروع المحلية والمراجع التي جُلبت؛ لا ينسخ قاعدة بيانات المسافر أو ملفات غير ملتزم بها أو مفاتيح. التحقق على runner مؤقت ليس نسخة مستقلة دائمة. احتفظ بنسخة مشفرة خارج GitHub وفق سياسة المشروع. لا ترفعها لمكان عام. 
