const cities = [['برشلونة','Barcelona'], ['مدريد','Madrid'], ['باريس','Paris']];
const normalize = name => name.trim().toLowerCase().replace(/[\u064b-\u065fـ]/g,'').replace(/[إآأ]/g,'ا').replace(/\s+/g,' ');
function identity(name) {
  const key = normalize(name);
  return cities.find(pair => pair.some(alias => normalize(alias) === key))?.[0] ?? key;
}

const generalWeb=()=>['traveler-general','traveler-general-rehearsal'].includes(process.env.EXPO_PUBLIC_RIHLA_APP_MODE);
function duplicateStop(keys) {
  if (!generalWeb()) return new Set(keys).size !== keys.length;
  // Returning to a city after another stop is deliberate itinerary order.
  return keys.some((key,i)=>i>0 && keys[i-1]===key);
}

function selection(stops, draft) {
  const names = [...stops, ...draft.split('،')].map(name => name.trim()).filter(Boolean);
  const keys = names.map(name => identity(name));
  const value = names.join('، ');
  if ((!names.length && draft.trim()) || keys.includes('')) return {error:'اكتب اسم الوجهة.'};
  if (duplicateStop(keys)) return {error:'الوجهة موجودة في مسارك.'};
  // Same text field as trip-request-model. Never silently truncate a city.
  if (value.length > 200 || draft.trim().length > 200) return {error:'اختصر أسماء الوجهات إلى 200 حرف أو أقل.'};
  return {names, value};
}

// Validate before the request model's 200-character normalization. Invalid text
// remains editable and cannot be silently replaced by a partial list.
function destinationState(stops, draft, commit = false) {
  const result = selection(stops, draft);
  if (result.error) return {stops, draft, error:result.error, value:''};
  const split = commit;
  return {stops:split ? result.names : stops, draft:split ? '' : draft, value:result.value};
}

function suggestions(stops, draft) {
  const visible = generalWeb() ? stops.slice(-1) : stops;
  const keys = new Set(visible.map(name => identity(name)));
  return cities.filter(([name, en]) => !keys.has(name) &&
    [name,en].some(alias => normalize(alias).includes(normalize(draft)))).map(([name]) => name);
}

function changeStart(start, end) {
  return {start, end:end && end < start ? null : end};
}
module.exports = {destinationState, selection, suggestions, changeStart};
