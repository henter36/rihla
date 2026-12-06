// Notice for the isolated, temporary account-session fixture only.
// No deployment location, production retention policy, or live integrations are assumed.
const retention='بيانات اصطناعية مؤقتة؛ تُزال قاعدة الاختبار عند إغلاق البيئة إغلاقًا طبيعيًا.';
const category=(id,label,purpose)=>({id,label,purpose,retention});
export function fixturePrivacySummary(requests){
 return {
  storage:{location:'بيئة اختبار محلية معزولة؛ ليست بيئة إنتاج.',backups:'لا تُنشئ هذه البيئة نسخًا احتياطية. مدة الاحتفاظ المقررة للنسخ في الإنتاج 35 يومًا؛ لم تُفعَّل دورة النسخ أو الحذف التلقائي هنا. استلام الطلب لا يعني تنفيذ الحذف.'},
  categories:[
   category('account','الحساب والجلسات','اختبار ربط البيانات بالحساب وسحب الجلسة'),
   category('trips','الرحلات والبرامج والحجوزات','اختبار حفظ البرنامج وربط تأكيدات الحجز'),
   category('wishlists','قوائم الرغبات','حفظ الأماكن التي يريد المسافر زيارتها دون تعديل برنامج الرحلة'),
   category('booking_mail_aliases','عناوين استقبال الحجوزات','اختبار إصدار وتدوير وإيقاف عناوين التحويل؛ لا استقبال فعلي للبريد'),
   category('booking_inbox','معاينات الحجوزات','حفظ الحقول المستخرجة للمراجعة دون متن الرسالة أو أسماء الركاب'),
   category('preferences','التفضيلات','اختبار تخصيص البرنامج'),
   category('confirmed_places','أماكن رحلتك المؤكدة','حفظ معرّف المحطة المعتمد لتقليل إعادة التأكيد؛ يرتبط بسجل الرحلة ويحذف معه'),
   category('research','مصادر البحث ومحاولات الإنشاء','اختبار التخطيط ومنع إعادة الطلبات'),
   category('privacy_requests','طلبات الخصوصية','اختبار استلام الطلب ومنع تكراره')
  ],
  integrations:[],
  // The internal seven-day deadline is tested in the request store. Do not
  // advertise automatic execution while this listener has no live scheduler.
  requests:requests.map(request=>request.kind==='delete'?{...request,executeAfter:null}:request)
 };
}
