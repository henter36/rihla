// View model for "add an activity at the best time" (issue #74, contract PlacementOptions).
const f = require('./format.cjs');
const {duration} = require('./day-model.cjs');

function dayLabel(model, dayId) {
  const days = model?.days ?? [];
  const i = days.findIndex(d => d.id === dayId);
  if (i < 0) return 'يوم غير معروف';
  return `اليوم ${i + 1} · ${f.dayDate(days[i].date)}`;
}

function impactLines(impact) {
  const lines = [];
  for (const m of impact?.moved ?? []) {
    const delta = m.toStart - m.fromStart;
    const dir = delta > 0 ? 'يتأخر' : 'يتقدم';
    lines.push({tone: 'warn', text: `${m.title} ${dir} ${duration(Math.abs(delta)) ?? ''} (${f.clock(m.fromStart)} ← ${f.clock(m.toStart)})`.replace('  ', ' ')});
  }
  for (const r of impact?.removed ?? []) lines.push({tone: 'danger', text: `يُستبعد ${r.title}`});
  if (Number.isFinite(impact?.walkDeltaKm) && impact.walkDeltaKm !== 0) {
    const sign = impact.walkDeltaKm > 0 ? '+' : '−';
    lines.push({tone: 'neutral', text: `المشي ${sign}${Math.abs(impact.walkDeltaKm)} كم`});
  }
  if (Number.isInteger(impact?.feasibilityDelta) && impact.feasibilityDelta !== 0) {
    lines.push({tone: impact.feasibilityDelta < 0 ? 'warn' : 'success', text: `قابلية التنفيذ ${impact.feasibilityDelta > 0 ? '+' : '−'}${Math.abs(impact.feasibilityDelta)}`});
  }
  if (!lines.length) lines.push({tone: 'success', text: 'لا يغيّر بقية اليوم'});
  return lines;
}

function placementView({result, model, candidate}) {
  const options = [...(result?.options ?? [])].sort((a, b) => a.rank - b.rank).slice(0, 3).map((o, i) => ({
    id: o.optionId,
    badge: i === 0 ? 'الأفضل' : null,
    when: `${dayLabel(model, o.dayId)} · ${f.clock(o.start)} – ${f.clock(o.end)}`,
    impact: impactLines(o.impact),
    reasons: (o.reasons ?? []).map(r => r.text),
    // Removing a pinned/confirmed item is never offered by the server; guard anyway.
    safe: !(o.impact?.removed ?? []).some(r => r.protected === true),
  }));
  return {
    title: candidate?.title ?? 'نشاط',
    subtitle: [candidate?.place && candidate.place !== candidate.title ? candidate.place : null, duration(candidate?.duration)].filter(Boolean).join(' · '),
    options,
    infeasible: options.length ? null : (result?.infeasible?.text ?? 'لا يوجد وقت مناسب في الأيام المتبقية.'),
    note: 'الاعتماد ينشئ اقتراح تعديل تراجعه قبل أن يتغير برنامجك.',
  };
}

// #605 (contract #682): «جد له وقتًا» from the wishlist. One suggested time with its reason, the
// rest under «أوقات أخرى». Unknown travel or rest is said, never shown as zero. With no option, no
// time is invented and the wish stays in the list.
const minutes = m => (Number.isInteger(m) ? duration(m) ?? `${m} دقيقة` : null);
function legLines(leg) {
  if (!leg) return [{tone: 'neutral', text: 'الانتقال والراحة حوله غير معروفين بعد'}];
  const part = (label, m) => `${label} ${minutes(m) ?? 'غير معروف'}`;
  const lines = [
    {tone: 'neutral', text: `${part('الانتقال قبله', leg.travelBeforeMinutes)} · ${part('بعده', leg.travelAfterMinutes)}`},
  ];
  if (leg.restBeforeMinutes !== null || leg.restAfterMinutes !== null) {
    lines.push({tone: 'neutral', text: `${part('راحة قبله', leg.restBeforeMinutes)} · ${part('هامش بعده', leg.restAfterMinutes)}`});
  }
  return lines;
}
const WISH_KEPT = 'لم نخترع وقتًا، وبقي في قائمة رغباتك.';
function blockedText(result, title) {
  if (result?.evidenceStatus === 'refresh_failed') return `تعذّر التحقق من ساعات «${title}» الآن. ${WISH_KEPT}`;
  if (result?.infeasible?.code === 'OPENING_WINDOWS_UNKNOWN') return `لا نعرف ساعات زيارة «${title}» بعد. ${WISH_KEPT}`;
  if (result?.infeasible?.code === 'NO_SLOT') return `لا وقت يتسع لـ«${title}» داخل ساعات زيارته دون تحريك أنشطتك. ${WISH_KEPT}`;
  return `${result?.infeasible?.text ?? 'لا يوجد وقت مناسب.'} ${WISH_KEPT}`;
}
// When no time is found, other wishes come first as alternatives (owner decision 3, #605). A new
// search runs only when the traveler presses for it; it is not offered until it has a contract.
function alternativesFor(wishlist, item) {
  return (wishlist?.items ?? []).filter(i => i.id !== item?.id).slice(0, 3).map(i => ({
    id: i.id, title: i.title,
    detail: [i.place !== i.title ? i.place : null, duration(i.duration)].filter(Boolean).join(' · '),
  }));
}
function wishlistPlacementView({result, model, item, wishlist = null}) {
  const title = item?.title ?? 'نشاط';
  const subtitle = [item?.place && item.place !== title ? item.place : null, duration(item?.duration)].filter(Boolean).join(' · ');
  if (result?.evidenceStatus === 'consent_required') {
    return {title, subtitle, options: [], more: [], infeasible: null, evidence: null, alternatives: [],
      consent: {text: `لم نتحقق من ساعات «${title}» بعد. نحتاج إذنك لنبحث عنها لهذا المكان وحده، مرة واحدة.`, action: 'اسمح بالتحقق لهذا المكان'},
      note: 'لا نبحث قبل إذنك، ولا يتغير برنامجك.', howChosen: null};
  }
  const sorted = [...(result?.options ?? [])].sort((a, b) => a.rank - b.rank).slice(0, 3);
  const all = sorted.map((o, i) => ({
    id: o.optionId,
    badge: i === 0 ? 'مقترح' : null,
    when: `${dayLabel(model, o.dayId)} · ${f.clock(o.start)} – ${f.clock(o.end)}`,
    impact: [...legLines(result?.legImpact?.[o.optionId]), ...impactLines(o.impact)],
    reasons: (o.reasons ?? []).map(r => r.text),
    safe: !(o.impact?.removed ?? []).some(r => r.protected === true),
  }));
  return {
    title, subtitle, consent: null,
    options: all.slice(0, 1), more: all.slice(1),
    infeasible: all.length ? null : blockedText(result, title),
    alternatives: all.length ? [] : alternativesFor(wishlist, item),
    evidence: result?.evidenceStatus === 'refreshed' ? 'تحققنا من ساعات الزيارة الآن.' : null,
    note: 'ساعات الزيارة لا تضمن توفر التذاكر. تراجع الانتقالات قبل أن يتغير برنامجك.',
    howChosen: 'نحسب الأوقات داخل ساعات زيارة المكان، دون تحريك أنشطتك أو مواعيدك المحمية. ونقترح ما يترك أكبر راحة قبله وهامش بعده.',
  };
}

module.exports = {placementView, wishlistPlacementView, impactLines, legLines, dayLabel};
