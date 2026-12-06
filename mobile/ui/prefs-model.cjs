// Editing model for /me/preferences (contract Preferences; issue #73).
// The server replaces the whole profile with CAS on `revision` and rejects
// unknown keys, so every save sends exactly these fields.
const FIELDS = ['revision', 'pace', 'maxWalkKm', 'travelers', 'spendLevel', 'interests', 'halalOnly', 'prayerAware', 'excludedPlaceIds'];

const PACE = [['relaxed', 'هادئ', '3–4 أنشطة يوميًا'], ['moderate', 'متوسط', '4–5 أنشطة'], ['intense', 'مكثف', '6 أنشطة فأكثر']];
const SPEND = [['budget', 'اقتصادي'], ['moderate', 'متوسط'], ['premium', 'مرتفع']];
const INTERESTS = [['history', 'تاريخ'], ['culture', 'ثقافة'], ['nature', 'طبيعة'], ['art', 'فن'], ['food', 'طعام'], ['markets', 'أسواق'], ['shopping', 'تسوق'], ['family', 'عائلي'], ['workshops', 'ورش عمل'], ['local_experiences', 'تجارب محلية'], ['sport', 'رياضة']];
const LIMITS = {walk: {min: 0, max: 30, step: 0.5}, adults: {min: 1, max: 20}, children: {min: 0, max: 20}};

const EDITORS = {
  pace: {title: 'إيقاع الرحلة', hint: 'عدد الأنشطة المقترح في اليوم.', kind: 'choice', options: PACE.map(([value, label, sub]) => ({value, label, sub}))},
  spend: {field: 'spendLevel', title: 'مستوى الإنفاق', hint: 'يؤثر في ترتيب الأماكن والمطاعم المقترحة.', kind: 'choice', options: SPEND.map(([value, label]) => ({value, label}))},
  walk: {field: 'maxWalkKm', title: 'أقصى مشي يومي', hint: 'بالكيلومتر. تتجاوزه البرامج المقترحة فقط مع تنبيه.', kind: 'number', ...LIMITS.walk},
  travelers: {title: 'المسافرون المعتادون', hint: 'يُستخدم افتراضيًا عند إنشاء رحلة جديدة.', kind: 'party'},
  interests: {title: 'الاهتمامات', hint: 'اختر ما يناسبك؛ يمكن اختيار أكثر من واحد.', kind: 'multi', options: INTERESTS.map(([value, label]) => ({value, label}))},
  homeBase: {title: 'مدينة السكن', hint: 'لنقترح الطيران أو القيادة إلى وجهتك (#184). تحفظها بنفسك؛ لا نتتبع موقعك.', kind: 'home'},
};
const editorFor = id => {
  const e = EDITORS[id];
  return e ? {id, field: e.field ?? id, ...e} : null;
};

function clamp(n, {min, max}) {
  return Math.min(max, Math.max(min, n));
}

// Returns a complete, valid profile with one field changed.
function applyEdit(prefs, field, value) {
  const next = toPayload(prefs);
  switch (field) {
    case 'pace':
    case 'spendLevel': {
      const allowed = (field === 'pace' ? PACE : SPEND).map(([v]) => v);
      next[field] = allowed.includes(value) ? value : null;
      break;
    }
    case 'maxWalkKm':
      next.maxWalkKm = Number.isFinite(value) ? Math.round(clamp(value, LIMITS.walk) * 2) / 2 : null;
      break;
    case 'travelers':
      next.travelers = value == null ? null : {adults: clamp(Math.trunc(value.adults), LIMITS.adults), children: clamp(Math.trunc(value.children), LIMITS.children)};
      break;
    case 'interests': {
      const known = new Set(INTERESTS.map(([v]) => v));
      next.interests = [...new Set((value ?? []).filter(v => known.has(v)))];
      break;
    }
    case 'homeBase': {
      if (!('homeBase' in next)) throw new Error('مدينة السكن غير مدعومة على هذا الخادم بعد.');
      const city = String(value?.city ?? '').trim().slice(0, 120);
      const airport = String(value?.airport ?? '').trim().toUpperCase();
      next.homeBase = city ? {city, ...(value.country ? {country: String(value.country).trim().slice(0, 120)} : {}), airport: /^[A-Z]{3}$/.test(airport) ? airport : null, hasCar: typeof value.hasCar === 'boolean' ? value.hasCar : null} : null;
      break;
    }
    case 'halalOnly':
    case 'prayerAware':
      next[field] = value === null ? null : value === true;
      break;
    default:
      throw new Error('حقل غير معروف');
  }
  return next;
}

function toPayload(prefs) {
  const p = prefs ?? {};
  return {
    revision: Number.isInteger(p.revision) ? p.revision : 0,
    pace: p.pace ?? null,
    maxWalkKm: Number.isFinite(p.maxWalkKm) ? p.maxWalkKm : null,
    travelers: p.travelers ? {adults: p.travelers.adults, children: p.travelers.children} : null,
    spendLevel: p.spendLevel ?? null,
    interests: Array.isArray(p.interests) ? [...p.interests] : [],
    halalOnly: typeof p.halalOnly === 'boolean' ? p.halalOnly : null,
    prayerAware: typeof p.prayerAware === 'boolean' ? p.prayerAware : null,
    excludedPlaceIds: Array.isArray(p.excludedPlaceIds) ? [...p.excludedPlaceIds] : [],
    // Sent only when the server already reports it: it rejects unknown keys (#184).
    ...('homeBase' in p ? {homeBase: p.homeBase ? {...p.homeBase} : null} : {}),
  };
}

function saveError(error) {
  if (error?.status === 409) return {message: 'تغيّرت التفضيلات من جهاز آخر. حمّلنا آخر نسخة؛ راجعها ثم احفظ من جديد.', reload: true};
  if (error?.status === 400) return {message: 'قيمة غير مقبولة. راجع الحقل ثم حاول مجددًا.', reload: false};
  if (error?.offline) return {message: 'لا اتصال بالخادم؛ لم يُحفظ التغيير.', reload: false};
  return {message: 'تعذر حفظ التغيير.', reload: false};
}

module.exports = {FIELDS, EDITORS, LIMITS, editorFor, applyEdit, toPayload, saveError};
