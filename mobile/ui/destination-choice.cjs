const cities = [['برشلونة','Barcelona'], ['مدريد','Madrid'], ['باريس','Paris']];
const normalize = name => name.trim().toLowerCase().replace(/[\u064b-\u065fـ]/g,'').replace(/[إآأ]/g,'ا').replace(/\s+/g,' ');
function identity(name) {
  const key = normalize(name);
  return cities.find(pair => pair.some(alias => normalize(alias) === key))?.[0] ?? key;
}

function selection(stops, draft) {
  const names = [...stops, ...draft.split('،')].map(name => name.trim()).filter(Boolean);
  const keys = names.map(name => identity(name));
  const value = names.join('، ');
  if (keys.includes('')) return {error:'اكتب اسم الوجهة.'};
  if (new Set(keys).size !== keys.length) return {error:'الوجهة موجودة في مسارك.'};
  // Same text field as trip-request-model. Never silently truncate a city.
  if (value.length > 200) return {error:'اختصر أسماء الوجهات إلى 200 حرف أو أقل.'};
  return {names, value};
}

function suggestions(stops, draft) {
  const keys = new Set(stops.map(name => identity(name)));
  return cities.filter(([name, en]) => !keys.has(name) &&
    [name,en].some(alias => normalize(alias).includes(normalize(draft)))).map(([name]) => name);
}

function changeStart(start, end) {
  return {start, end:end && end < start ? null : end};
}
module.exports = {selection, suggestions, changeStart};
