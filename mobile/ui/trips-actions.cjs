// «يحتاج إجراء منك» on «رحلاتي» (#411): each action opens the place where it is done, instead of
// being listed as a reminder. The plan is decided here; the shell carries it out.
//
// Contract ActionItem.kind and target: link_confirmation {inboxItemId}, book_activity {activityId},
// fill_gap {dayId}, review_route {dayId}, resolve_conflict {dayId, activityId}.
// «أكمل الحجز» on the trip card sends {kind:'book_all'}.

const NEEDS_SERVER = 'يحتاج هذا الإجراء اتصالًا بالإنترنت.';

const PLAN = {
  // The first activity still to book; without one, the program itself.
  book_all: (_target, ctx) => {
    const first = ctx.actions.find(a => a.kind === 'book_activity' && a.target?.activityId);
    return first ? planAction(first, ctx) : {open: 'program'};
  },
  link_confirmation: (target, {offline}) => {
    if (offline) return {note: NEEDS_SERVER};
    return target.inboxItemId ? {open: 'inbox_review', inboxItemId: target.inboxItemId} : {open: 'account'};
  },
  book_activity: (target, {offline}) => {
    if (offline) return {note: NEEDS_SERVER};
    return target.activityId ? {open: 'activity', activityId: target.activityId} : {open: 'program'};
  },
  // Reading the day works offline; checking its transitions needs the server.
  review_route: (target, {offline}) =>
    offline || !target.dayId ? {open: 'day', dayId: target.dayId ?? null} : {open: 'recheck', dayId: target.dayId},
  resolve_conflict: (target, {offline}) =>
    target.activityId && !offline ? {open: 'activity', activityId: target.activityId} : {open: 'day', dayId: target.dayId ?? null},
  fill_gap: target => ({open: 'day', dayId: target.dayId ?? null}),
};

function planAction(action, {offline = false, actions = []} = {}) {
  const plan = PLAN[action?.kind];
  return plan ? plan(action.target ?? {}, {offline, actions}) : {open: 'program'};
}

// The day the action points at, if the trip's program has it.
function findDay(model, dayId) { return (dayId && model?.days?.find(d => d.id === dayId)?.id) ?? null; }
// Calls the one handler the plan names: a note, or the place to open (program when unknown).
function runPlan(plan, handlers, tripId) {
  const key = plan.note ? 'note' : plan.open;
  return (handlers[key] ?? handlers.program)(plan, tripId);
}
module.exports = {planAction, findDay, runPlan, NEEDS_SERVER};
