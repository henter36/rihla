// A saved trip the model planned (#485), shown in the app's own day screen and activity page
// (owner, 11 Dec: «بطاقات» meant this design). Built only from ReferencePlanProposed; nothing
// here is fetched, inferred or invented. What the plan does not carry (a licensed photo, a
// feasibility score, a booking) is left out, never shown empty or guessed.
const f = require('./format.cjs');
const rv = require('./reference-plan-view.cjs');

// Times read left to right inside Arabic text (#572): «09:00 – 17:00», never «17:00 – 09:00».
const ltr = text => `\u2066${text}\u2069`;
const range = (start, minutes) => ltr(`${f.clock(start)} – ${f.clock(Math.min(1440, start + minutes))}`);
const count = (n, forms) => f.arabicCount(n, forms);
const VISITS = {zero: 'لا أنشطة', one: 'نشاط واحد', two: 'نشاطان', few: k => `${k} أنشطة`, many: k => `${k} نشاطًا`};

function chooseDay(days, today, requested) {
  if (requested && days.some(d => d.id === requested)) return requested;
  return days.find(d => d.date === today)?.id ?? days.find(d => d.date > today)?.id ?? days[0]?.id ?? null;
}

const estimated = fact => fact?.basis !== 'traveler' && fact?.verification !== 'supported';

// A card says only what the plan supports: availability from a read source, and at most one
// pill for what still needs checking (the same line the review screen shows).
function visitItem(v, sources, quiet, journey) {
  const event=journey?.version===2 && v.kind==='event' ? rv.eventFacts(v) : null;
  const status = rv.statusLine(v, {quiet});
  const flags = [];
  if (v.kind === 'protected') flags.push('موعدك الثابت');
  if (event) flags.push(...event.lines);
  else if (status && status.tone !== 'muted') flags.push(status.text);
  const availability = event?.availability ?? rv.availabilityText(v);
  return {
    type: 'visit', id: v.id, activityId: v.id, title: rv.cleanTitle(v.title),
    place: v.place?.name ?? '', time: range(v.start, v.durationMinutes),
    length: f.minutes(v.durationMinutes) + (estimated(v.duration) && v.kind !== 'protected' ? ' · تقديرية' : ''),
    booking: availability ? {label: availability, tone: v.availability === 'reported_unavailable' ? 'warn' : 'neutral', detail: null} : null,
    flags,
    sources: (sources ?? []).length,
  };
}

function durationStatus(l,unknown){
  return !unknown && estimated(l.duration) ? 'مدة تقديرية' : null;
}
function legItem(l, names, day, journey) {
  const unknown=day && l.durationMinutes===null;
  const pending=generalJourney(journey)&&l.status==='unverified';
  if (!pending && !unknown && l.status === 'unverified') { return {type:'note', id:l.id, text:'انتقال غير متحقق', time:null}; }
  if (l.durationMinutes === 0 && !day) return {type: 'note', id: l.id, text: 'في المكان نفسه', time: null};
  return {
    type: 'leg', id: l.id, mode: rv.legMode(l,day,journey)+(unknown?' · المدة غير محددة':''),
    from: names.get(l.fromId) ?? '', to: names.get(l.toId) ?? '',
    window: legWindow(l,day), minutes: Number.isInteger(l.durationMinutes) ? l.durationMinutes : null,
    status: pending ? 'انتقال غير متحقق' : durationStatus(l,unknown),
  };
}

function quietPlan(plan) {
  const visits = plan.days.flatMap(d => d.visits).filter(v => v.kind !== 'protected');
  const facts = visits.flatMap(v => [v.hours, v.dateEvidence, v.place?.identity, v.place?.location]);
  return visits.length > 0 && !facts.some(x => x?.verification === 'supported' || x?.basis === 'traveler');
}

// Options remain outside the scheduled sequence and never become visit cards.
function planningNotes(plan, day) {
  const notes = (day.preliminaryOptions ?? []).map(option => {
    const time = option.proposedStart == null ? '' : ' · وقت مقترح ' + ltr(f.clock(option.proposedStart));
    return {type: 'note', id: day.id + ':option:' + option.id, time: null,
      text: 'خيار مبدئي خارج الجدول · ' + rv.cleanTitle(option.title) + time + ' — ' + option.reason};
  });
  if (plan.issues?.some(issue => issue.dayId === day.id && issue.code === 'LEG_REVIEW_REQUIRED')) {
    notes.push({type: 'note', id: day.id + ':review-legs', time: null,
      text: 'الانتقالات تحتاج إلى مراجعة قبل الاعتماد على هذا الجدول.'});
  }
  return notes;
}

// The same shape as day-model.cjs dayProgramView, so DayScreen shows it unchanged.
function daySubtitle(day) {
  const date = f.shortDate(day.date);
  const fixed = day.visits.filter(v => v.kind === 'protected');
  if (!fixed.length) return date;
  const hint = fixed.length === 1 ? 'موعد ثابت ' + ltr(f.clock(fixed[0].start)) : 'مواعيد ثابتة';
  return [date, hint].filter(Boolean).join(' · ');
}

const {generalJourney,daySequence,legDay,legWindow,excursionLabel,completionNotice}=require('./whole-journey.cjs');
function referenceDayView({plan, dayId, today, journey}) {
  const days = plan?.days ?? [];
  if (!days.length) return {empty: true, chips: [], items: [], title: 'لا أيام في هذه الرحلة'};
  const selected = chooseDay(days, today, dayId);
  const index = days.findIndex(d => d.id === selected);
  const day = days[index];
  const quiet = quietPlan(plan);
  const manyCities = new Set(days.map(d => d.city).filter(Boolean)).size > 1;
  const names = new Map([[`${day.id}:start`, day.startPlace?.name ?? ''], [`${day.id}:end`, day.endPlace?.name ?? ''],
    ...day.visits.map(v => [v.id, rv.cleanTitle(v.title)])]);
  const items=daySequence(day,journey).map(({visit,leg,from,to,stop,main})=>{
    if(main)return {type:'leg',main:true,...main,from:'',to:'',minutes:null,status:null};
    if(visit){
      const item=visitItem(visit,plan.sources,quiet,journey);
      if(generalJourney(journey))item.card=rv.visitView(visit,plan.sources,quiet,journey,day);
      return item;
    }
    const item=legItem(leg,names,legDay(day,journey),journey);
    if(from)item.from=from;
    if(to)item.to=to;
    if(stop)item.stop=stop;
    return item;
  });
  items.push(...planningNotes(plan, day));
  if (day.freeTimeNote) items.push({type: 'note', id: `${day.id}:free`, text: day.freeTimeNote, time: null});
  const legs = items.filter(i => i.type === 'leg');
  const transferLabel = rv.transferDayLabel(day, journey);
  const estimatedLegs = legs.filter(l => l.status).length;
  let warning = null;
  if (quiet) warning = 'لم يُتحقق من تفاصيل هذا البرنامج بعد، كالمواقع والساعات.';
  else if (estimatedLegs) warning = `${rv.legCount(estimatedLegs)} بمدة تقديرية من النموذج`;
  if (plan.readiness === 'draft') { warning = 'مسودة، غير جاهزة للتنفيذ'; }
  return {
    empty: false, dayId: selected,
    title: `اليوم ${index + 1}`, subtitle: f.dayDate(day.date),
    chips: days.map((d, i) => ({id: d.id, label: `اليوم ${i + 1}` + (d.transitionStatus === "unverified" ? " · فيه انتقال غير متحقق" : ""), sub: daySubtitle(d), selected: d.id === selected, isToday: d.date === today})),
    // The city joins the summary only when the trip moves between cities.
    summary: [transferLabel ? transferLabel + ' · نطاق اليوم' : count(day.visits.length, VISITS), excursionLabel(day,journey), ltr(`${f.clock(day.start)} – ${f.clock(day.end)}`), manyCities ? day.city : null].filter(Boolean).join(' · '),
    feasibility: null,
    warning: [completionNotice(journey),warning].filter(Boolean).join(' ') || null, warningTone: 'info',
    startPlace: day.startPlace?.name ?? '', endPlace: day.endPlace?.name ?? '',
    items,
  };
}

// The sources a visit's facts actually rest on, read ones only.
function visitSources(v, all) {
  const byId = new Map((all ?? []).map(s => [s.id, s]));
  const facts = [v.place?.identity, v.place?.location, v.hours, v.dateEvidence, v.duration, v.priceEvidence, v.availabilityEvidence, v.summary?.fact];
  const ids = [...new Set(facts.filter(x => x?.verification === 'supported').flatMap(x => x.sourceIds ?? []))];
  return ids.map(id => byId.get(id)).filter(s => s?.retrievedAt && String(s.url).startsWith('https://'))
    .map(s => ({id: s.id, url: s.url, label: s.title || s.url, status: 'مصدر مقروء', at: f.shortDate(String(s.retrievedAt).slice(0, 10))}));
}

function draftWarning(plan, day, visitId) {
  if (plan.readiness !== 'draft') return null;
  const gaps = (day.legs ?? []).filter(leg => leg.status === 'unverified');
  const notices = ['مسودة، غير جاهزة للتنفيذ.'];
  if (gaps.some(leg => leg.toId === visitId)) notices.push('الانتقال إلى هذا النشاط غير متحقق.');
  if (gaps.some(leg => leg.fromId === visitId)) notices.push('الانتقال بعد هذا النشاط غير متحقق.');
  return notices.join(' ');
}

// The same shape as activity-model.cjs activityView, so ActivityScreen shows it unchanged.
function referenceActivityView({plan, dayId, visitId}) {
  const index = (plan?.days ?? []).findIndex(d => d.id === dayId);
  const day = plan?.days?.[index];
  const v = day?.visits.find(x => x.id === visitId);
  if (!v) return null;
  const quiet = quietPlan(plan);
  const status = rv.statusLine(v, {quiet});
  const query = rv.mapQuery(v);
  const sources = visitSources(v, plan.sources);
  const price = rv.priceText(v);
  const facts = [
    {label: 'في برنامجك', value: `اليوم ${index + 1} · ${f.dayDate(day.date)}`},
    {label: 'الوقت', value: range(v.start, v.durationMinutes)},
    {label: 'المدة', value: f.minutes(v.durationMinutes) + (estimated(v.duration) && v.kind !== 'protected' ? ' (تقديرية)' : '')},
    {label: 'ساعات العمل', value: v.openingStart != null && v.openingEnd != null && rv.openingText(v) ? ltr(`${f.clock(v.openingStart)} – ${f.clock(v.openingEnd)}`) : 'غير مؤكدة'},
  ];
  if (price) facts.push({label: 'السعر', value: price});
  const event=v.kind==='event'?rv.eventFacts(v):null;
  const availability = event?.availability ?? rv.availabilityText(v);
  if(event){
    facts.push({label:'الفعالية',value:event.lines.join(' · ')}, {label:'التذاكر',value:availability});
  }
  return {
    title: rv.cleanTitle(v.title),
    place: v.place?.name && v.place.name !== v.title ? v.place.name : null,
    draftWarning: draftWarning(plan, day, visitId),
    address: v.place?.address ?? null,
    maps: query
      ? {label: 'افتح في الخرائط', url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`, note: 'بحث بالاسم والعنوان؛ تأكد أنه المكان الصحيح قبل الذهاب.'}
      : null,
    summary: rv.aboutText(v),
    summaryNote: 'لا نبذة عن هذا النشاط بعد.',
    summarySource: null,
    facts,
    flags: ['للعرض فقط', v.kind === 'protected' ? 'موعدك الثابت' : null, status && status.tone !== 'muted' ? status.text : null].filter(Boolean),
    booking: {state: 'none', title: 'الحجز', note: availability ?? 'هذا برنامج تخطيط: لا حجز ولا تأكيد توفر.'},
    sources,
    sourcesNote: sources.length ? null : 'لم يُقرأ مصدر يدعم تفاصيل هذا النشاط بعد.',
    actions: [],
  };
}

module.exports = {referenceDayView, referenceActivityView, chooseDay};
