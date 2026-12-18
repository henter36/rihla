// Local starting-point shortcuts only. Nothing is selected until the traveler chooses it.
const points = [
  [['مدريد','madrid'],'ساحة بويرتا ديل سول، مدريد'],
  [['برشلونة','barcelona'],'ساحة كاتالونيا، برشلونة'],
  [['باريس','paris'],'ساحة الكونكورد، باريس'],
  [['إسطنبول','اسطنبول','istanbul'],'ميدان تقسيم، إسطنبول'],
  [['الرياض','riyadh'],'محطة قطار الرياض، الرياض'],
  [['جدة','جده','jeddah'],'محطة قطار الحرمين، جدة'],
  [['لندن','london'],'ميدان ترافالغار، لندن'],
  [['روما','rome'],'محطة روما تيرميني، روما'],
];

function pointChoices(form) {
  const city = form.destination.trim().toLowerCase();
  const shortcut = points.find(([names])=>names.includes(city))?.[1];
  const places = (form.fixed ?? []).map(row=>row.place?.trim()).filter(Boolean);
  return [...new Set([...(shortcut ? [shortcut] : []), ...places])];
}

function dayBase(form) {
  const stay = form.basePlace?.trim();
  if (stay) return stay;
  const point = form.dayPoint?.trim();
  if (!point) throw new Error('اختر نقطة لبداية اليوم والعودة إليها. المبيت اختياري.');
  if (point.length > 300 || Array.from(point).some(ch=>ch.codePointAt(0)<32 || ch.codePointAt(0)===127)) throw new Error('راجع اسم نقطة بداية اليوم.');
  return point;
}

function changeBase(form, key, value) {
  const next = {...form,[key]:value};
  if (key === 'destination' && value.trim() !== form.destination.trim()) next.dayPoint = '';
  if (key === 'basePlace' && value.trim()) next.dayPoint = '';
  return next;
}

module.exports = {pointChoices,dayBase,changeBase};
