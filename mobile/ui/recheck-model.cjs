// «أعد حساب التنقل» (#311): re-check one day's transitions with the places and modes already saved.
// The request is a no-op proposal (delay of 0 minutes, allowed by the Edit contract): nothing in the
// day moves, and the route review that follows is the same one every edit goes through. Provider
// results are not stored, so every re-check queries again; nothing is reused between two checks.
const REAL = item => item.kind === 'transition' && item.from !== item.to
  && !['same_label_identity_unchecked', 'historical_transition_not_rechecked'].includes(item.status);

// Shown only for a day still ahead (or today before anything is done) that has a real trip to check.
// A day already under way goes through «تأخرت», which re-plans from where the traveler is.
function recheckable(model, dayId, today) {
  const day = model?.days?.find(d => d.id === dayId);
  if (!day || (today && day.date < today)) return false;
  if (day.activeResume || day.items.some(i => i.completed)) return false;
  return day.items.some(REAL);
}

function recheckRequest(model, dayId) {
  if (!model?.days?.some(d => d.id === dayId)) throw new Error('اليوم غير موجود في البرنامج.');
  return {kind: 'delay', day: dayId, minutes: 0};
}

// The server answers with the proposed trip; a re-check must leave every activity where it is.
// Returns the titles that would move (an empty list when nothing moves or the day is not echoed).
function moved(model, dayId, proposal) {
  const day = model.days.find(d => d.id === dayId);
  const next = proposal?.next?.days?.find(d => d.id === dayId);
  if (!day || !next) return [];
  const start = new Map(next.activities.map(a => [a.id, a.start]));
  return day.items.filter(i => i.activityId && start.has(i.activityId) && start.get(i.activityId) !== i.start).map(i => i.title);
}

const quote = t => '«' + t + '»';
const TEXT = {
  button: 'أعد حساب التنقل',
  hint: 'يتحقق من انتقالات هذا اليوم بالأماكن والوسائل المحفوظة؛ لا يحرك أي نشاط',
  title: 'إعادة حساب التنقل',
  intro: 'نعيد التحقق من انتقالات اليوم بالأماكن والوسائل التي اخترتها. لا يتحرك أي نشاط.',
  moved: titles => `لم نكمل: إعادة الحساب كانت ستحرك ${titles.map(quote).join('، ')}. استخدم «انقل» أو «تأخرت» لتغيير الوقت.`,
  done: 'حُفظت نتيجة التحقق من انتقالات اليوم.',
  approve: 'احفظ الاختيارات',
  reviewTitle: 'نتيجة التحقق',
};

module.exports = {recheckable, recheckRequest, moved, TEXT};
