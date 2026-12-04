# البحث إلى مسودة البرنامج — Alpha

- POST /research/activities يستدعي البحث الحي ثم طلب استخراج منظم منفصل باستخدام Responses API. الطلبان مدفوعان عند تشغيل مفتاح حقيقي.
- بطاقات مستشهد بها ترتبط بمقطع من **إجابة النموذج**، لا بمحتوى أصلي مستقل. لا يؤكد التطبيق صحة الفعالية أو توفرها.
- سجل المصادر في SQLite يحفظ روابط الاستشهادات وعناوينها وآخر ظهورها حسب الوجهة، لا محتوى Google ولا نسخة من مواقع الجهات. GET /research/sources?destination=Girona يعرض آخر 100 رابط.
- planning اختياري: basePlace, zone (IANA), mode (walk/car/transit/taxi), start/end بالدقائق المحلية. مسودة أولية لمبيت واحد، حتى 45 يومًا؛ لا تدرج إلا أحداثًا لها تاريخ ووقت بداية ونهاية صريحان. لا يُحفظ البرنامج ولا يُعتمد، وتظل المسارات غير المتحققة محجوبة بمحرك القيود.
- واجهة الجوال تعرض المرشحات والمصادر والبحث عن الموقع في Google Maps (رابط بحث وليس نتيجة مؤكدة). وقت المعاينة الافتراضي في الواجهة 09:00–20:00.
- اختبارات node: npm test. اختبار حي لاحق بعد تشغيل الخادم بمفتاح موجود محليًا. لا ترسل المفتاح أو رمز التطوير إلى GitHub.
- لم تُنفذ بعد مراجعة المصادر الأصلية مستقلاً، اختيار ومطابقة Place ID مع النشاط بصورة مؤكدة، صور مرخصة، ربط المسارات بالمسودة، تحسين متعدد المدن، سجل متحقق للمنظمين أو حفظ المسودة المعتمدة. لا تستخدم هذه النسخة تجاريًا.

- يُعاد إرسال حتى 12 رابطًا سابقًا كمرشحات بحث، دون حصر البحث فيها أو اعتماد محتواها.
- POST /places/preview يدعم البحث عن مكان عبر Places API (New) ويعرض المرشحات فقط، دون حفظ بيانات Google أو اختيار تطابق تلقائي. لا توجد صور حاليًا.
- الاختبار الحي المركب من جذر المشروع بعد npm run build: `npm run research:plan -- --live Girona 2027-01-01 2027-01-03 Europe/Madrid "اسم المبيت" "فعاليات البلديات والجمعيات والأسواق"`. يستخدم سجلًا مؤقتًا في الذاكرة، ويحتوي على طلبين مدفوعين لـOpenAI. البرنامج الناتج مسودة، لا حجز أو اعتماد.

## Recovery from incomplete extraction
- The extractor starts at 10,000 output/reasoning tokens and retries extraction once at 20,000 **only** for `max_output_tokens`. GPT-5 mini/nano extraction uses low reasoning; search settings remain unchanged. Both attempts can be billed. Refusals, content filtering and HTTP errors are not retried. Errors report safe diagnostics rather than secrets or full raw responses.
- The local CLI `--live` saves the research report and request to `.rihla-research/checkpoint.json` (ignored by Git, private file permissions). To resume extraction, use the same command and arguments with `--resume` instead of `--live`. A matching checkpoint is reusable for at most 24 hours; it is not automatically deleted. Never share or commit the checkpoint; delete it locally when no longer needed. The previous version did not save checkpoints.
- The checkpoint is a local development convenience, not trusted verification of activity data. The API endpoint does not accept a client-supplied checkpoint. Live testing remains required.

## Search-stage diagnostics
The research request has a 25,000 maximum output/reasoning token ceiling, a concise answer target of up to eight candidates, and low reasoning for GPT-5 mini/nano. Actual usage may be lower; this is not a financial cap. Search never retries automatically. UNSOURCED_RESULT now includes safe diagnostic counts and completion status. Incomplete or refused output is not accepted. NO_RESEARCH_CHECKPOINT means the previous search did not create a checkpoint (or it was removed). Live behavior needs validation. No real key or paid request is used by automated tests.

## Calendar candidate model
Numbered activity blocks group their own citations, not independent proof. Separate fixed events, date ranges, recurring weekly/daily visits, opening windows, estimated visit duration and closures. Literal field witnesses are required. Any detected closure language prevents flexible placement until review; uncertain schedule text is not scheduled. Weekly dates are calculated from calendar rules, not confirmed availability. Coverage reports empty days and all drafts remain non-approvable. No direct organizer retrieval or route verification was added in this change. Regression tests use synthetic Girona-style examples, not real event availability.

## Deterministic numbered-block extraction
- Numbered headers of the form `1) Original name — venue — schedule` are extracted locally with exact identity evidence. A fully parseable cited report no longer requires a second paid model call; irregular blocks alone use the existing structured extraction. A valid heading does not prove an event exists. Local extraction intentionally leaves missing/ambiguous hours, pricing, booking, or dates unknown and uses the lower bound of explicitly stated visit estimates. A candidate with closure language is withheld from scheduling. All results remain tentative.
- `npm run research:plan -- --offline ...` uses the same arguments and an existing matching, unexpired local checkpoint; no provider calls are made. `unparsedEvidenceBlocks` identifies unsupported formats. Past search usage in output describes the checkpoint, not new consumption. Independent verification, route matching, and additional discovery are still necessary. Regression fixtures are representative of reported Girona failures, not verified event listings.

## Calendar edge cases and verification queue
Short closure dates are resolved only within an explicitly stated season when there is exactly one possible date, preserving the original text. Arabic diacritics are ignored only when matching recurrence words. Unresolved closures still block scheduling. Each candidate has a verificationQueue entry with missing fields and original candidate links, not independently verified evidence. No external requests are made by this queue. Do not treat it as an organizer check.

## Enrichment alpha (explicit opt-in)
`npm run research:plan -- --enrich ...` reads the matching unexpired local checkpoint, performs offline extraction, then at most two additional provider requests: fresh organizer-oriented review (8 tools / 12k output tokens), and, after successful review with uncovered days, targeted supplementary discovery (6 tools / 10k output tokens). Not a monetary cap. No automatic retries. Fresh cited model observations are NOT direct independent organizer confirmation. Exact identity, date-specific windows and contradictions are checked. New supplementary candidates remain outside the timeline until reviewed. Price/booking notes are retained in review evidence but not promoted into confirmed fields. No routes/booking confirmation. Results saved locally in ignored `.rihla-research/enriched.json` (0600 file); checkpoint retained. CLI only; no enrichment API or mobile control yet.
