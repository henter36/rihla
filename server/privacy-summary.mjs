// Notice for the isolated, temporary account-session fixture only.
// No deployment location, production retention policy, or live integrations are assumed.
const retention='بيانات اصطناعية مؤقتة؛ تُزال قاعدة الاختبار عند إغلاق البيئة إغلاقًا طبيعيًا.';
const category=(id,label,purpose)=>({id,label,purpose,retention});
export function fixturePrivacySummary(requests){
 return {
  storage:{location:'بيئة اختبار محلية معزولة؛ ليست بيئة إنتاج.',backups:'لا تُنشئ هذه البيئة نسخًا احتياطية. سياسة النسخ والحذف للإنتاج غير معتمدة؛ استلام الطلب لا يعني تنفيذ الحذف.'},
  categories:[
   category('account','الحساب والجلسات','اختبار ربط البيانات بالحساب وسحب الجلسة'),
   category('trips','الرحلات والبرامج والحجوزات','اختبار حفظ البرنامج وربط تأكيدات الحجز'),
   category('preferences','التفضيلات','اختبار تخصيص البرنامج'),
   category('confirmed_places','أماكن رحلتك المؤكدة','حفظ معرّف المحطة المعتمد لتقليل إعادة التأكيد؛ يرتبط بسجل الرحلة ويحذف معه'),
   category('research','مصادر البحث ومحاولات الإنشاء','اختبار التخطيط ومنع إعادة الطلبات'),
   category('privacy_requests','طلبات الخصوصية','اختبار استلام الطلب ومنع تكراره')
  ],
  integrations:[],
  requests
 };
}
