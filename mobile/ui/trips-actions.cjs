// «يحتاج إجراء منك» on «رحلاتي» (#411): each action opens the place where it is done, instead of
// being listed as a reminder. The plan is decided here; the shell carries it out.
//
// Contract ActionItem.kind and target: link_confirmation {inboxItemId}, book_activity {activityId},
// fill_gap {dayId}, review_route {dayId}, resolve_conflict {dayId, activityId}.
// «أكمل الحجز» on the trip card sends {kind:'book_all'}.

const NEEDS_SERVER = 'يحتاج هذا الإجراء اتصالًا بالإنترنت.';

function planAction(action, {offline = false, actions = []} = {}) {
  const kind = action?.kind;
  const target = action?.target ?? {};
  if (kind === 'book_all') {
    // The first activity still to book; without one, the program itself.
    const first = actions.find(a => a.kind === 'book_activity' && a.target?.activityId);
    if (first) return planAction(first, {offline, actions});
    return {open: 'program'};
  }
  if (kind === 'link_confirmation') {
    if (offline) return {note: NEEDS_SERVER};
    if (!target.inboxItemId) return {open: 'account'};
    return {open: 'inbox_review', inboxItemId: target.inboxItemId};
  }
  if (kind === 'book_activity') {
    if (offline) return {note: NEEDS_SERVER};
    if (!target.activityId) return {open: 'program'};
    return {open: 'activity', activityId: target.activityId};
  }
  if (kind === 'review_route') {
    // Reading the day works offline; checking its transitions needs the server.
    if (offline || !target.dayId) return {open: 'day', dayId: target.dayId ?? null};
    return {open: 'recheck', dayId: target.dayId};
  }
  if (kind === 'resolve_conflict') {
    if (target.activityId && !offline) return {open: 'activity', activityId: target.activityId};
    return {open: 'day', dayId: target.dayId ?? null};
  }
  if (kind === 'fill_gap') return {open: 'day', dayId: target.dayId ?? null};
  return {open: 'program'};
}

module.exports = {planAction, NEEDS_SERVER};
