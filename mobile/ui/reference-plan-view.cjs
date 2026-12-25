// The model-authored program (#529 / #485 T1, contract ReferencePlanProposed) as the traveler
// reads it. The model's order and times are shown as they are; nothing is rescheduled here.
//
// One rule carries the whole display: what the traveler is told about a fact comes from its
// basis and verification only (never from the model's free note), and at most one line under
// a visit says what still needs checking. Evidence details stay in the admin panel.
const f = require('./format.cjs');

const SETTLED = new Set(['supported']);
const isSettled = fact => !!fact && (fact.basis === 'traveler' || SETTLED.has(fact.verification));
const conflicting = fact => fact?.verification === 'conflicting';

// «conflicting» covers sources that disagree and sources that disagree with the model (#534),
// so the warning says what to do, not who disagrees.
// Most important first: whether it happens, where it is, when it opens. Duration last: an
// estimated duration does not stop a visit, it only says so («مدة تقديرية», #527).
const CHECKS = [
  {fact: v => v.dateEvidence, when: v => v.kind === 'event', open: 'يحتاج تأكيد موعد الفعالية', clash: 'موعد الفعالية غير مؤكد، تحقّق قبل الذهاب'},
  // Which place and where it is read as one thing to the traveler.
  {facts: v => [v.place?.identity, v.place?.location], open: 'الموقع يحتاج تأكيدًا', clash: 'الموقع غير مؤكد، تحقّق قبل الذهاب'},
  {fact: v => v.hours, open: 'ساعات العمل تحتاج تحققًا', clash: 'ساعات العمل غير مؤكدة، تحقّق قبل الذهاب'},
];

// The line one check gives for a visit, or null. Quiet (nothing checked anywhere): only a
// conflict or an event's date is worth a line.
function checkLine(check, visit, quiet) {
  if (check.when && !check.when(visit)) return null;
  const facts = check.facts ? check.facts(visit) : [check.fact(visit)];
  if (facts.some(x => conflicting(x))) return {tone: 'warn', text: check.clash};
  if (quiet && !check.when) return null;
  return facts.every(x => isSettled(x)) ? null : {tone: 'info', text: check.open};
}

function statusLine(visit, {quiet = false} = {}) {
  // The traveler's own fixed appointment is theirs; Rihla does not question it.
  if (visit.kind === 'protected') return null;
  for (const check of CHECKS) {
    const line = checkLine(check, visit, quiet);
    if (line) return line;
  }
  if (!quiet && visit.duration?.basis === 'model_estimate') return {tone: 'muted', text: 'مدة تقديرية'};
  return null;
}

const hostOf = url => { try { return new URL(url).host; } catch { return null; } };

// The official source, when one supports a fact of this visit and was actually read.
function sourceLink(visit, sources) {
  const byId = new Map((sources ?? []).map(s => [s.id, s]));
  const facts = [visit.hours, visit.dateEvidence, visit.place?.identity, visit.place?.location];
  for (const fact of facts) {
    if (fact?.verification !== 'supported') continue;
    for (const id of fact.sourceIds ?? []) {
      const s = byId.get(id);
      if (s?.retrievedAt && String(s.url).startsWith('https://')) return {url: s.url, label: s.title || hostOf(s.url) || 'المصدر'};
    }
  }
  return null;
}

// A price is shown only when a read source supports it, with the time it was read.
function priceText(visit) {
  const p = visit.price;
  if (!p || visit.priceEvidence?.verification !== 'supported') return null;
  if (visit.kind==='event' && (typeof p.fetchedAt!=='string' || !Number.isFinite(Date.parse(p.fetchedAt)))) return null;
  return `${p.amount} ${p.currency}`;
}

const MODE = {walk: 'مشيًا', car: 'بالسيارة', transit: 'نقل عام', taxi: 'سيارة أجرة', rail: 'قطار', flight: 'طيران', ferry: 'عبّارة', other: 'تنقل'};

const {checkoutHotel}=require('./journey-stops.cjs');
function legMode(leg,day,journey){
  if(generalJourney(journey)&&leg.mode===null)return 'وسيلة التنقل غير محددة';
  const mode=MODE[leg.mode]??MODE.other;
  // The final block may include luggage collection and several modes.
  return day && leg.toId===day.id+':end' && checkoutHotel(journey,day)
    ? mode+' · إجمالي الانتقال' : mode;
}
function legView(leg,day,journey) {
  if(generalJourney(journey)&&leg.status==='unverified'){
    const length=leg.durationMinutes===null?'المدة غير محددة':f.minutes(leg.durationMinutes);
    return {id:leg.id,window:legWindow(leg,day),text:legMode(leg,day,journey)+' · '+length+' · انتقال غير متحقق',
      estimated:false,note:'تحقق من الوصول قبل الموعد التالي.'};
  }
  if (day && leg.durationMinutes===null) {
    return {id:leg.id,window:legWindow(leg,day),text:legMode(leg,day,journey)+' · المدة غير محددة',estimated:false,note:null};
  }
  if (leg.status === 'unverified') {
    return {id:leg.id, from:leg.fromId, to:leg.toId, text:'انتقال غير متحقق', estimated:false, note:'تحقق من الوصول قبل الموعد التالي.', unverified:true};
  }
  const estimated = leg.duration?.basis !== 'traveler' && leg.duration?.verification !== 'supported';
  const length = leg.durationMinutes === 0 && !generalJourney(journey) ? 'في المكان نفسه' : f.minutes(leg.durationMinutes);
  return {id: leg.id, window:legWindow(leg,day), from: leg.fromId, to: leg.toId, text: `${legMode(leg,day,journey)} · ${length}`, estimated, note: estimated && leg.durationMinutes > 0 ? 'مدة تنقل تقديرية' : null};
}

// When nothing in the plan has been checked yet (no trusted evidence wired, #543), the same
// «needs checking» line under every visit says nothing. Then the plan says it once, and a
// visit keeps only what is particular to it: a conflict or an unconfirmed event date.
function nothingChecked(plan) {
  const visits = plan.days.flatMap(d => d.visits).filter(v => v.kind !== 'protected');
  const facts = visits.flatMap(v => [v.hours, v.dateEvidence, v.place?.identity, v.place?.location]);
  return visits.length > 0 && !facts.some(f => f?.verification === 'supported' || f?.basis === 'traveler');
}

// Facts a card shows beside the time (#21 UX review): how long, when it opens, whether a
// booking is needed. Opening hours are left out when sources disagree; the status line says so.
function openingText(visit) {
  if (visit.kind==='event' && !isSettled(visit.hours)) return null;
  if (visit.openingStart == null || visit.openingEnd == null || conflicting(visit.hours)) return null;
  return `يفتح ${f.clock(visit.openingStart)}–${f.clock(visit.openingEnd)}`;
}
const AVAILABILITY = {reported_available: 'متاح حسب المصدر', reported_unavailable: 'غير متاح حسب المصدر', not_required: 'لا يحتاج حجزًا'};
function availabilityText(visit) {
  if (visit.availabilityEvidence?.verification !== 'supported') return null;
  return AVAILABILITY[visit.availability] ?? null;
}
// The model's short description of the place, unless a source contradicts it.
function aboutText(visit) {
  const s = visit.summary;
  return s && typeof s.text === 'string' && s.text.trim() !== '' && !conflicting(s.fact) ? s.text.trim() : null;
}
// What a maps app is asked for when the traveler taps «افتح في الخرائط»: the place, never the lodging.
function mapQuery(visit) {
  if (visit.kind === 'protected') return null;
  const q = [visit.place?.name, visit.place?.address].filter(x => typeof x === 'string' && x.trim() !== '').join('، ');
  return q === '' ? null : q;
}
const mapUrl = q => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;

// #572: a model title sometimes carries its own time range («09:30–12:00 | جولة…»). The card
// already shows the scheduled time, and inside Arabic text the range reads reversed, so a
// range at either end of the title is dropped. The schedule's own start and length stay the truth.
const LEADING = /^\d{1,2}:\d{2} ?[–—-] ?\d{1,2}:\d{2}/;
const TRAILING = /\d{1,2}:\d{2} ?[–—-] ?\d{1,2}:\d{2}$/;
const SEPARATORS = new Set([' ', '|', '·', ':', '،', ',', '–', '—', '-']);
function trimSeparators(t) {
  let a = 0, b = t.length;
  while (a < b && SEPARATORS.has(t[a])) a++;
  while (b > a && SEPARATORS.has(t[b - 1])) b--;
  return t.slice(a, b);
}
function cleanTitle(title) {
  if (typeof title !== 'string') return '';
  const flat = title.replace(/\s+/g, ' ').trim();
  let t = flat;
  const lead = LEADING.exec(t);
  if (lead) t = trimSeparators(t.slice(lead[0].length));
  const tail = TRAILING.exec(t);
  if (tail) t = trimSeparators(t.slice(0, tail.index));
  return t === '' ? flat : t;
}

// Scheduled events retain their place in the program. Evidence for one
// claim (including opening hours) never vouches for the other claims.
function eventFacts(v) {
  const checks=CHECKS.map(check=>checkLine(check,v,false)).filter(Boolean);
  const lines=['فعالية مقترحة',...checks.map(c=>c.text)];
  if (!priceText(v)) lines.push('السعر غير مؤكد');
  return {lines,availability:availabilityText(v)??'توفر التذاكر غير مؤكد',
    tone:checks.some(c=>c.tone==='warn')?'warn':'info'};
}
const {visitMedia}=require('./visit-media.cjs');
function visitView(visit, sources, quiet = false,journey,day) {
  const query = mapQuery(visit);
  return {
    ...(generalJourney(journey)?{media:visitMedia(journey,day,visit)}:{}),
    length: f.minutes(visit.durationMinutes),
    opening: openingText(visit),
    availability: availabilityText(visit),
    about: aboutText(visit),
    map: query ? mapUrl(query) : null,
    id: visit.id,
    title: cleanTitle(visit.title),
    place: visit.place?.name ?? '',
    address: visit.place?.address ?? null,
    time: `${f.clock(visit.start)}–${f.clock(visit.start + visit.durationMinutes)}`,
    fixed: visit.kind === 'protected',
    conditional: visit.readiness === 'conditional' && visit.kind !== 'protected',
    status: statusLine(visit, {quiet}),
    source: sourceLink(visit, sources),
    price: priceText(visit),
  };
}

// Events whose date is not established: outside the schedule, under «خيارات مبدئية».
// «أضفها» asks the model to verify and returns a change to review; it never adds directly.
function optionView(option) {
  return {id: option.id, title: cleanTitle(option.title), place: option.place?.name ?? '', reason: option.reason, line: 'يحتاج تأكيد موعد الفعالية', at: option.proposedStart == null ? null : f.clock(option.proposedStart)};
}

// Issues that need the traveler go to «يحتاج إجراء منك»; the rest are shown where they apply.
function issueViews(issues) {
  const all = (issues ?? []).map(i => ({dayId: i.dayId, activityId: i.activityId, code: i.code, text: i.note, needsTraveler: !!i.requiresTravelerInput}));
  return {forTraveler: all.filter(i => i.needsTraveler), inline: all.filter(i => !i.needsTraveler)};
}

const LEGS = {one: 'انتقال واحد', two: 'انتقالان', few: k => `${k} انتقالات`, many: k => `${k} انتقالًا`};
const legCount = n => f.arabicCount(n, LEGS);
function transferDayLabel(day, journey) {
  if (journey?.version !== 2 || day.visits.length || !day.legs.length) return undefined;
  return legCount(day.legs.length) + ' بلا زيارات';
}

function planView(plan,journey) {
  if (plan?.strategy !== 'reference_model') return null;
  const quiet = nothingChecked(plan);
  const days = plan.days.map(d => {
    const transferLabel = transferDayLabel(d, journey);
    const items=daySequence(d,journey).map(({visit,leg,to,from,stop,main})=>{
      if(main)return {type:'leg',main:true,id:main.id,text:main.mode,window:main.window};
      if(visit){
        const card=visitView(visit,plan.sources,quiet,journey,d);
        if(journey?.version===2 && visit.kind==='event'){
          const event=eventFacts(visit);
          card.availability=event.availability;
          card.status={tone:event.tone,text:event.lines.join(' · ')};
        }
        return {type:'visit',...card};
      }
      const item=legView(leg,legDay(d,journey),journey);
      if(to)item.text+=' · إلى '+to;
      if(from)item.text+=' · من '+from;
      if(stop)item.stop=stop;
      return {type:'leg',...item};
    });
    return {
      // #573: the day reads as «الثلاثاء 22 ديسمبر»; the ISO date stays for keys and records.
      id: d.id, date: d.date, label: [f.dayDate(d.date) ?? d.date,excursionLabel(d,journey)].filter(Boolean).join(" · ") + (d.transitionStatus === 'unverified' ? ' · فيه انتقال غير متحقق' : ''), city: d.city,
      ...(transferLabel ? {transferLabel} : {}),
      hours: `${f.clock(d.start)}–${f.clock(d.end)}`,
      start: d.startPlace?.name ?? '', end: d.endPlace?.name ?? '',
      items,
      options: d.preliminaryOptions.map(o => optionView(o)),
      freeTime: d.freeTimeNote,
    };
  });
  const issues = issueViews(plan.issues);
  // Saving is always offered; «conditional» only says that some facts still need checking.
  let summary = null;
  if (quiet) summary = 'لم يُتحقق من تفاصيل هذا البرنامج بعد، كالمواقع والساعات. تبقى الرحلة قابلة للحفظ.';
  else if (plan.readiness === 'conditional') summary = 'بعض التفاصيل تحتاج تحققًا، وتبقى الرحلة قابلة للحفظ.';
  if (plan.readiness === 'draft') { summary = 'مسودة، غير جاهزة للتنفيذ'; }
  return {days, issues, summary:completionNotice(journey) ?? summary};
}

// Where the phone finds the model's program (#21). The shapes are the ones asked of the server
// in #485 and still proposed: a draft from GET /itineraries/{id} carries `referencePlan`
// beside its usual `trip.revision`; a saved trip's GET /trips/{id}/model carries the same plan.
const isReference = plan => plan?.strategy === 'reference_model' && Array.isArray(plan.days);
const {generalJourney,wholePlan,daySequence,legDay,legWindow,excursionLabel,completionNotice} = require('./whole-journey.cjs');
function fromDraft(draft) {
  const plan = wholePlan(draft);
  if (plan && draft.status === 'itinerary_draft' && draft.bookingExecuted === false && Number.isInteger(draft.trip?.revision)) {
    if(generalJourney(draft.journey)&&Object.hasOwn(draft,'canSaveDraft')){
      const canSave=draft.canSaveDraft===true&&draft.decision?.canSaveDraft===true;
      return {plan,journey:draft.journey,revision:draft.trip.revision,draftOnly:true,canSave};
    }
    return {plan,journey:draft.journey,revision:draft.trip.revision,canSave:draft.canApprove === true};
  }
  if (!isReference(draft?.referencePlan) || !Number.isInteger(draft.trip?.revision)) return null;
  if (draft.referencePlan.version === 3) {
    const canSave = draft.referencePlan.readiness === 'draft' && draft.canSaveDraft === true && draft.canApprove === false;
    return {plan:draft.referencePlan, revision:draft.trip.revision, draftOnly:true, canSave};
  }
  // canApprove (server, advisory): false when the draft expired or now clashes with a fixed
  // appointment of the traveler. The approval itself is checked again on the server.
  return {plan: draft.referencePlan, revision: draft.trip.revision, canSave: draft.canApprove !== false};
}
function fromTripModel(model) {
  const plan = wholePlan(model);
  if (plan && model.kind === 'private_reference_trip') return {plan,journey:model.journey};
  return isReference(model?.referencePlan) ? {plan:model.referencePlan} : null;
}

// ReferencePlanSaveProposed, exactly: saving is planning only, nothing is booked or confirmed.
const saveBody = (revision, draftOnly = false) => ({saveMode: draftOnly ? 'draft' : 'planning', baseRevision: revision, acceptTentativeActivities: true});

// The saved trip's id from the approve reply; nothing else in it is trusted for display.
const savedTripId = reply => reply?.trip?.id ?? reply?.tripId ?? null;

const SAVE = {
  access: 'بعد الحفظ يمكنك عرض البرنامج في «رحلاتي». تعديل الأنشطة غير متاح حاليًا.',
  consent: 'أفهم أن هذا برنامج تخطيط: لا حجز ولا تأكيد توفر، وما يحتاج تحققًا مذكور تحت كل زيارة.',
  cta: 'احفظ الرحلة',
  saving: 'جارٍ الحفظ…',
  // A changed draft is read again before saving; never overwritten silently.
  stale: 'تغيّرت المسودة منذ فتحها. أعدنا قراءتها؛ راجعها ثم احفظ.',
  expired: 'انتهت صلاحية المسودة. ابدأ من جديد؛ لم يُحفظ شيء.',
  blocked: 'لا يمكن حفظ هذا البرنامج الآن: انتهت صلاحيته أو صار يتعارض مع موعد ثابت لديك. ابدأ من جديد.',
};
function saveError(e) {
  const code = e?.body?.code ?? e?.code;
  if (e?.status === 409 || code === 'REFERENCE_APPROVAL_STALE') return {text: SAVE.stale, reread: true};
  if (e?.status === 410 || e?.status === 404) return {text: SAVE.expired, reread: false};
  return {text: 'تعذر تأكيد الحفظ. راجع «رحلاتي» أو أعد المحاولة من هنا بنفس الطلب.', reread: false};
}

// A request that ended without a draft (#557, ReferenceJob*Proposed): what the traveler reads,
// and what they can do. None of these is saved, and none re-sends the request by itself.
const OUTCOME = {
  question: 'نحتاج معلومة واحدة قبل إعداد البرنامج.',
  questionHint: 'عدّل الطلب بإضافة الإجابة، ثم اطلب البرنامج من جديد.',
  partial: 'أعددنا بعض الأيام فقط، فلا تُحفظ كرحلة.',
  partialHint: 'ابدأ من جديد بالتواريخ نفسها أو بالأيام الناقصة.',
  // The diagnostics are for the admin panel (owner, 7 Dec); the traveler learns only that the
  // program needs correcting before it can be saved.
  review: 'وجدنا في البرنامج ما يحتاج تصحيحًا قبل حفظه، ولم يُحفظ شيء.',
  reviewHint: 'ابدأ من جديد، أو عدّل الطلب.',
};
const DAY_NAME = d => { try { return new Intl.DateTimeFormat('ar', {weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC'}).format(new Date(d + 'T00:00:00Z')); } catch { return d; } };
function blockedOutcome(status) {
  const o = status?.status === 'blocked' ? status.outcome : null;
  if (o?.status === 'needs_input' && typeof o.question === 'string') return {kind: 'question', title: OUTCOME.question, question: o.question, hint: OUTCOME.questionHint};
  if (o?.status === 'partial_plan' && isReference(o.plan) && Array.isArray(o.missingDates))
    return {kind: 'partial', title: OUTCOME.partial, view: planView(o.plan), missing: o.missingDates.map(d => DAY_NAME(d)), hint: OUTCOME.partialHint};
  if (o?.status === 'review_needed' && isReference(o.plan)) return {kind: 'review', title: OUTCOME.review, view: planView(o.plan), hint: OUTCOME.reviewHint};
  return null;
}
const isReferenceSummary = t => t?.kind === 'private_reference_trip';

module.exports = {visitView,eventFacts, planView, legMode, legCount, transferDayLabel, cleanTitle, openingText, availabilityText, aboutText, mapQuery, statusLine, sourceLink, legView, priceText, isSettled, fromDraft, fromTripModel, saveBody, savedTripId, saveError, SAVE, blockedOutcome, OUTCOME, isReferenceSummary};
