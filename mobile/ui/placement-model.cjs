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

module.exports = {placementView, impactLines, dayLabel};
