import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import savedDays from '../mobile/ui/reference-day-view.cjs';
import navigation from '../mobile/ui/program-days.cjs';
import rv from '../mobile/ui/reference-plan-view.cjs';

const {dayChoices,neighbors,dayNotices}=navigation;
const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-partial-schedule-v3.json',import.meta.url),'utf8'));

test('day navigation follows model order, rejects a stale selection and never wraps',()=>{
 const days=[{id:'z',date:'2027-01-01'},{id:'a',date:'2027-01-02'},{id:'x',date:'2027-01-03'}];
 const first=dayChoices(days,'gone');
 assert.equal(first.selected,days[0]);
 assert.deepEqual(neighbors(first.chips),{previous:undefined,next:'a'});
 const middle=dayChoices(days,'a');
 assert.deepEqual(neighbors(middle.chips),{previous:'z',next:'x'});
 assert.equal(middle.chips.filter(chip=>chip.selected).length,1);
 assert.equal(middle.chips[1].sub,'2 يناير');
 assert.equal(neighbors(dayChoices(days,'x').chips).next,undefined);
 assert.deepEqual(neighbors([]),{});
 assert.equal(dayChoices([],null).selected,undefined);
});

test('Madrid day two keeps the protected time and uncertain leg on day one discoverable without mutation',()=>{
 const view=rv.planView(example.draft.referencePlan);
 const before=structuredClone(view);
 const first=view.days[0];
 const {selected}=dayChoices(view.days,view.days[1].id);
 assert.notEqual(selected.id,first.id);
 const group=dayNotices(view.days,view.issues.inline).find(g=>g.id===first.id);
 assert.equal(group.number,1);
 const palace=group.notices.find(note=>note.text==='جولة القصر الملكي');
 assert.match(palace.time,/14:30/);
 assert.ok(group.notices.some(note=>note.text==='انتقال غير متحقق'));
 assert.deepEqual(view,before);
});

test('a one-day plan offers no adjacent days or invented exceptions',()=>{
 const day={id:'day',date:'2027-01-01',items:[]};
 const {chips}=dayChoices([day],null);
 assert.deepEqual(neighbors(chips),{previous:undefined,next:undefined});
 assert.deepEqual(dayNotices([day],[]),[]);
});

test('a reopened itinerary signals a fixed appointment on a different day',()=>{
 const plan=example.saved.referencePlan;
 const view=savedDays.referenceDayView({plan,dayId:plan.days[1].id,today:'2026-12-22'});
 assert.equal(view.chips[1].selected,true);
 assert.match(view.chips[0].sub,/موعد ثابت .*14:30/);
 assert.doesNotMatch(view.chips[1].sub,/موعد ثابت/);
});
