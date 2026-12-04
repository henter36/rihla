# CLAUDE.md

اقرأ `docs/COLLABORATION_ar.md` قبل أي تعديل؛ هو المرجع الملزم.

- **مجالي:** `mobile/`، `admin/`، `docs/ux/`: الشاشات، والمكوّنات، ورموز التصميم، ولوحة الإدارة (الواجهة فقط)، واختبارات الواجهات في `tests/`.
- **ليس مجالي:** `server/`، `core/`، `scripts/research-*` (يملكها GPT). أحتاج تغييرًا فيها ← قضية بوسم `core`.
- **الفروع:** `ui/<موضوع>`.
- **العقد:** أبني على `contracts/openapi.yaml`. للنقاط `proposed` أستخدم أمثلة `contracts/examples/proposed/` عبر خادم تجريبي، ولا أفترض حقولًا غير موجودة في المخطط. أي نقطة جديدة أحتاجها ← PR بوسم `contract` يضيفها `proposed` مع مثال.
- **المواصفات:** `docs/ux/RIHLA_UX_REDESIGN_v2_ar.md`.
- **قبل الـPR:** `npm test`، وتصدير Expo للمنصتين كما في CI.
- **لا commit أو push دون طلب المالك.**
