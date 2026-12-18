const {shortDate} = require('./format.cjs');

function dayChoices(days, requested) {
  const selected = days.find(day => day.id === requested) ?? days[0];
  const chips = days.map((day, index) => ({
    id: day.id, label: 'اليوم ' + (index + 1), sub: shortDate(day.date) ?? day.date,
    selected: day === selected,
  }));
  return {selected, chips};
}

function neighbors(chips) {
  const i = chips.findIndex(chip => chip.selected);
  if (i < 0) return {};
  return {previous: chips[i - 1]?.id, next: chips[i + 1]?.id};
}

// Show exceptions even when their day is not currently selected. No new travel facts.
function dayNotices(days, inline) {
  return days.flatMap((day, index) => {
    const notices = [];
    for (const item of day.items) {
      if (item.type === 'visit' && item.fixed) notices.push({time:item.time, text:item.title});
    }
    if (day.items.some(item => item.type === 'leg' && item.unverified)) {
      notices.push({text:'انتقال غير متحقق'});
    }
    for (const issue of inline) {
      if (issue.dayId === day.id) notices.push({text:issue.text});
    }
    return notices.length ? [{id:day.id, number:index+1, notices}] : [];
  });
}
module.exports = {dayChoices, neighbors, dayNotices};
