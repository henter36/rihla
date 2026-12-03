# رِحلة — RIHLA V1.0 alpha / الدفعة الهندسية الثانية

حزمة تطوير مستقلة للمشروع وليست تطبيقًا منشورًا. تحفظ مواصفات PRD 1.2 وUX handoff في docs. تستخدم TypeScript للنواة السابقة وNode.js للخادم وSQLite للتجربة المحلية. تتضمن مصدر React Native/Expo لتجربة محاكي محلي، لم يُبنَ أو يُختبر على iOS/Android هنا. لا توجد اشتراكات أو عمليات حجز مدفوعة مفعلة.

## تشغيل الخادم محليًا

يتطلب Node.js >=22.13 وTypeScript (تثبيت اعتماد النواة مرة واحدة عند الحاجة). من مجلد الحزمة:

```sh
npm --prefix core install
npm test
cp .env.example .env
```

ولّد رمز تطوير عشوائيًا (`node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`) وضعه في RIHLA_DEV_TOKEN داخل .env. شغّل `npm start`. الخادم محصور في 127.0.0.1:8787، ولا يستخدم في الإنترنت أو الإنتاج. فحص الحالة: `curl http://127.0.0.1:8787/health`. الرمز المحلي ليس مصادقة متعددة المستخدمين. لا تدخل معلومات مسافرين حقيقية في هذه المرحلة. SQLite غير مشفرة في هذا النموذج.

## OpenAI والخرائط

اضبط OPENAI_API_KEY وOPENAI_MODEL على نموذج مدعوم بـ web_search ومتاح في حسابك، وGOOGLE_MAPS_API_KEY على مفتاح خادم مقيد بـ Routes API. لا تضع المفاتيح في تطبيق الجوال أو Git أو المحادثة. تُنفذ الطلبات الخارجية فقط بعد طلب المستخدم لمسار البحث أو معاينة المسار؛ قد تتكلف رسومًا. `health` يثبت وجود الإعداد لا نجاح الاتصال. لم تُجرَ طلبات حية مدفوعة؛ الاختبارات تحاكي ردود المزودين. مصدر رسمي: https://developers.openai.com/api/docs/guides/tools-web-search و https://developers.google.com/maps/documentation/routes/transit-route .

## API

- GET /health — حالة الإعداد
- GET /trips — الرحلات المحلية
- POST /trips — إنشاء مسودة منظمة (days، بيانات اليوم والنشاط كما في core/src/engine.ts، لا تقبل مسارات متحققة من العميل)
- GET /trips/:id — الرحلة والتعارضات
- POST /trips/:id/proposals — اقتراح تعديل delay/remove/replace/endPlace
- POST /trips/:id/proposals/:proposalId/approve — اعتماد من سجل الخادم فقط؛ يرفض التعارض أو النسخة القديمة
- POST /trips/:id/bookings — استيراد تأكيد يقدمه المستخدم، يضاف إلى الجدول ويحمي موعده؛ لا ينفذ حجزًا
- POST /research — destination,startDate,endDate (YYYY-MM-DD),preferences. البحث باللغة المحلية في الجهات الأصلية، وإرجاع مرشحات نصية وروابط الاستشهاد؛ لا يُدرجها تلقائيًا ولا يضمن صحة كل معلومة
- POST /routes/preview — originPlaceId,destinationPlaceId,mode (car/walk/transit),departureTime (RFC3339 مطلوب للنقل العام). يعيد زمنًا ومسافة وتفاصيل النقل من المزود عند الاتصال؛ لا يحفظ بيانات Google ولا يربطها تلقائيًا بالنواة

جميع المسارات عدا health تحتاج Authorization: Bearer <رمز التطوير المحلي>.

## تطبيق الجوال (مصدر أولي، غير مبني)

`cd mobile && npm install && npx expo install --fix && npx expo start`؛ استخدم محاكيًا متوافقًا مع Expo SDK 54 أو حدّث SDK بشكل منضبط. iOS Simulator يصل إلى 127.0.0.1؛ Android Emulator إلى 10.0.2.2. قد يتطلب بناء تطوير محلي وإعداد اتصال HTTP للمحاكي؛ لا تفتح الخادم للشبكة العامة. يدخل المختبر رمز التطوير المحلي داخل التطبيق. الواجهة تعرض الرحلات، اليوم الكامل، معاينة تأخير واعتماد، وصفحة بحث ومصادر. لا يوجد بناء APK/IPA ولا اختبار أصلي أو نشر متجر هنا.

## الاختبارات وحدود الدفعة

11 اختبارًا للنواة السابقة + 9 اختبارات API والتخزين والربط المحاكى. لا تزال النواة محدودة بوسيلة واحدة لكل يوم، ولا تدعم إعادة تخطيط يوم نشط من الموقع الحالي أو تحسينًا شاملاً أو عبور منتصف الليل. أي انتقال غير متحقق يمنع اعتماد التعديل. نتيجة Google لا تنتقل إلى المحرك بعد: يتطلب ذلك طبقة ربط معرّفات الأماكن وتواريخ صلاحية البيانات وجداول النقل. البحث النصي المرشح ليس برنامجًا منظّمًا؛ يلزم استخراج مخطط موثق لكل نشاط والتحقق من المصادر والوقت. لا توجد تكاملات حجز أو أسعار حية أو مصادقة إنتاجية أو مزامنة. لا يوجد مفتاح API ضمن الحزمة.

## أول دفعة لاحقة

1. اختبار اتصال OpenAI حيًا بميزانية محددة، ثم مخرجات بحث منظمة لكل نشاط مع تحقق منفصل.
2. ربط Google Places وRoutes بهويات الأماكن ووقت صلاحية المصدر، ثم محرك مسارات متعدد الوسائل وفترات الإيجار.
3. PostgreSQL + PostGIS ومصادقة المستخدمين وعزل البيانات وRLS، وسياسة الخصوصية. لا تستبدلها بقاعدة SQLite التجريبية عند النشر.
4. تشغيل المحاكي ثم اختبار رحلة كاملة، قبل تكاملات مزودي الحجوزات المعتمدين.

## Repository archive and backups

Historical prototypes and the first core delivery are in `archive/`. See `CHANGELOG.md` and `docs/GITHUB_BACKUP_ar.md` for private GitHub setup and restore instructions. The current production-candidate source is in `core/`, `server/`, and `mobile/`. Historical prototypes are not deployable production assets.
