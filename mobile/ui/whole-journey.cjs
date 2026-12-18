// ReferenceWholeJourneyV2Proposed is separate from a bare version-2 day plan.
function wholePlan(envelope) {
  const j = envelope?.journey;
  if (j?.version !== 2 || j.bookingExecuted !== false || envelope.referencePlan) return null;
  const p = j.referencePlan;
  if (p?.version !== 2 || p.strategy !== 'reference_model' || !Array.isArray(p.days) || !p.days.length) return null;
  if (![j.dayBindings,j.travelSegments,j.lodging,j.stops].every(value=>Array.isArray(value))) return null;
  return p;
}

const modes = {flight:'طيران',rail:'قطار',car:'سيارة',transit:'نقل عام',taxi:'سيارة أجرة',ferry:'عبّارة',walk:'مشي',bike:'دراجة'};
const roles = {outbound:'الذهاب',intercity:'بين المدن',return:'العودة'};
const units = {person:'للشخص',party:'للمجموعة',vehicle:'للمركبة',room:'للغرفة'};
const join = parts => parts.filter(Boolean).join(' · ');
function price(cost) {
  if (!cost || !Number.isFinite(cost.amount) || cost.amount < 0 || !units[cost.unit]) return null;
  return `تقدير للمقارنة ${cost.amount} ${cost.currency} ${units[cost.unit]}`;
}
function status(item) {
  if (item.bookingStatus === 'confirmed_from_evidence') return 'حجز موثّق';
  if (item.bookingStatus === 'traveler_reported') return 'بحسب المسافر';
  return 'مقترح';
}
const time = stamp => stamp?.slice(0,16).replace('T',' ');
const mode = item => join([modes[item.mode] ?? 'انتقال',item.durationMinutes == null ? null : item.durationMinutes+' دقيقة',price(item.cost)]);
function transport(segment) {
  const route = 'من '+segment.fromPlace.name+' إلى '+segment.toPlace.name;
  return {title:join([roles[segment.role],mode(segment),status(segment)]),
    lines:[join([route,time(segment.departAt),time(segment.arriveAt)]),
      ...segment.alternatives.map(a=>'بديل · '+mode(a))]};
}
// Use local calendar dates as supplied, never the browser's time zone.
function belongs(segment,day,j,binding) {
  const date = segment.departAt?.slice(0,10);
  if (date && j.referencePlan.days.some(d=>d.date===date)) return date === day.date;
  if (segment.role === 'outbound') return day.date === j.startDate;
  if (segment.role === 'return') return day.date === j.endDate;
  return binding && j.dayBindings.find(b=>b.stopId===segment.toStopId)?.dayId === day.id;
}
function journeyRows(j,dayId) {
  const day = j?.referencePlan.days.find(d=>d.id===dayId);
  if (!day) return [];
  const binding = j.dayBindings.find(b=>b.dayId===day.id);
  const rows = j.travelSegments.filter(t=>belongs(t,day,j,binding)).map(segment=>transport(segment));
  const group = j.lodging.find(g=>binding && g.id===binding.lodgingGroupId && g.stopId===binding.stopId && g.nights.includes(day.date));
  if (group?.options.length) rows.push({title:'خيارات المبيت لهذه الليلة',lines:group.options.map(o=>
    join([o.name,o.area,status(o),price(o.pricePerNight)]))});
  return rows;
}
module.exports = {wholePlan,journeyRows};
