import {initialForm,previewRequest} from '../mobile/ui/new-trip-model.cjs';
import {nextRange} from '../mobile/ui/written-trip.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fields from '../mobile/ui/request-choices.cjs';
import {travelerScenario} from '../mobile/ui/general-traveler-fields.cjs';
import {copy} from '../mobile/ui/answer-copy.cjs';
import {ownerSession} from '../mobile/scripts/general-owner.mjs';

test('written suggestions yield to edits, and the original prose survives submission',()=>{
 const t='  مدريد ٥ أيام مع العائلة ومتاحف  ';
 const first=fields.infer({choices:true},t);
 assert.equal(first.destination,'');
 assert.equal(first.destinationHint,'مدريد');
 assert.equal(first.durationHint,5);
 const changed=fields.manual(first,'destination',{destination:'فيينا'});
 const final=fields.forSubmission(fields.infer(changed,t),'Europe/Vienna');
 assert.equal(final.destination,'فيينا');
 assert.equal(final.appointmentZone,'Europe/Vienna');
 assert.equal(travelerScenario(final).preferences,t);
 assert.equal(final.startDate,undefined);
});
test('a calm description stays qualitative even when it mentions a different number of visits',()=>{
 for(const text of ['أريد رحلة هادئة تتضمن ثلاث زيارات قصيرة يوميًا. اختر أنت الوجهة والمدة.','رحلة هادئة مع أربع زيارات كل يوم','أبحث عن الهدوء']){
  const form=fields.infer({choices:true},text);
  assert.equal(form.wholePace,'calm');
  const input=flexibleRequest(fields.forSubmission(form),'id');
  assert.deepEqual(input,{requestId:'id',travelerScenario:{preferences:text}});
  assert.equal(form.wholePace,'calm');
 }
});
test('manual pace choices survive later prose, including the same calm value',()=>{
 const text='رحلة هادئة';
 for(const [key,value,max] of [['pace','calm',2],['wholePace','balanced',3],['wholePace','full',5]]){
  const manual=fields.manual(fields.infer({choices:true},text),key,{wholePace:value});
  const edited=fields.infer(manual,text+' مع العائلة');
  const input=flexibleRequest(fields.forSubmission(edited),'id');
  assert.equal(input.activityPreferences.maxDailyActivities,max);
  assert.equal(input.travelerScenario.preferences,edited.preferences);
 }
});
test('dated submissions retain the fixed booking and interests without an inferred visit cap',()=>{
 const now=Date.UTC(2027,0,1);
 const text='رحلة هادئة مع متاحف';
 const form=fields.infer({...initialForm(now),choices:true,initialDestination:'مدريد',manual:{when:true},
  fixed:[{title:'موعد',place:'برادو',date:'2027-01-16',start:'10:00',duration:'60'}]},text);
 const send=value=>previewRequest(fields.forSubmission(value,'Europe/Madrid'),'ddeeb111-1668-41ab-b445-09924206f358',now);
 const input=send(form);
 assert.deepEqual(input.activityPreferences.interests,['culture']);
 assert.equal(input.activityPreferences.maxDailyActivities,undefined);
 assert.equal(input.startDate,'2027-01-15');
 assert.equal(input.fixedAppointments[0].start,600);
 assert.equal(input.travelerScenario.preferences,text);
 assert.equal(send(fields.manual(form,'wholePace',{wholePace:'balanced'})).activityPreferences.maxDailyActivities,3);
});
test('no age is supplied for an unknown child and a known infant remains zero',()=>{
 const party={children:2,ages:[0,null],month:'مايو 2027'};
 const partial=fields.forSubmission(party);
 assert.equal(partial.childAges,undefined);
 assert.match(partial.preferences,/الطفل 1 · 0/);
 assert.doesNotMatch(partial.preferences,/الطفل 2/);
 assert.equal(partial.startDate,undefined);
 assert.deepEqual(fields.forSubmission({...party,ages:[0,5]}).childAges,[0,5]);
});
test('inline references keep numbers and working source targets without visible URLs',()=>{
 const original='السعر [50 يورو](https://example.test/offer) للشخص https://example.test/offer';
 assert.deepEqual(copy(original),{text:'السعر 50 يورو للشخص',sources:['https://example.test/offer']});
 assert.equal(copy('https://name:password@example.test/').sources.length,0);
});
test('only an explicit matching origin is reused and only on a new owner session',async()=>{
 const open=(input,locked=false)=>ownerSession({forOwner:()=>({
  createSession:()=>({mode:'operator',requestId:'new',locked}),
  trips:{list:()=>[{requestId:'old'}]},result:()=>({context:{input}})
 })},'owner',undefined,true);
 const input={requestId:'old',origin:'الرياض'};
 assert.equal((await open(input)).previousOrigin,'الرياض');
 assert.equal((await open(input,true)).previousOrigin,null);
 assert.equal((await open({...input,requestId:'other'})).previousOrigin,null);
});
test('manual interests win and negated museums and calm do not become requirements',()=>{
 const text='إلى مدريد، بدون متاحف ولا هدوء';
 const value=fields.infer({},text);
 assert.deepEqual(value.interests,[]);
 assert.equal(value.wholePace,null);
 assert.equal(value.preferences,text);
 assert.deepEqual(fields.infer(fields.manual(value,'interests',{interests:['food']}),text).interests,['food']);
});
test('an unqualified date range never supplies a year or a family count',()=>{
 const request=fields.infer({},'مدريد مع العائلة من ٤ إلى ٨ مايو');
 assert.equal(request.writtenWhen,'4–8 مايو · السنة غير محددة');
 assert.equal(request.startDate,undefined);
 assert.equal(request.party,'عائلة');
 assert.equal(request.partySelected,false);
 const full=fields.infer({},'مدريد مع زوجتي من 4 إلى 8 مايو 2027');
 assert.equal(full.startDate,undefined);
 assert.deepEqual(full.tentative,{year:2027,month:5,from:4,to:8});
 assert.equal(full.adults,2);
 assert.equal(fields.infer({},'أسبوع في مايو').durationHint,7);
 assert.equal(fields.infer({},'خمسة أيام في دبي').durationHint,5);
 assert.equal(fields.infer({},'مدريد في مايو').writtenWhen,'مايو');
});
test('departure offsets, companions and unconfirmed ranges stay separate',()=>{
 const after=fields.infer({},'نسافر دبي بعد أسبوع بدون أطفال');
 assert.equal(after.durationHint,null);
 assert.equal(fields.infer({},'نسافر دبي لمدة أسبوع').durationHint,7);
 assert.equal(fields.infer({},'بعد ٥ أيام').durationHint,null);
 assert.equal(fields.infer({},'بعد أسبوع لمدة ٣أيام').durationHint,3);
 assert.equal(after.party,null);
 assert.equal(fields.infer({},'مع أصدقائي').party,'أصدقاء');
 assert.equal(fields.infer({},'بعد أسبوع لمدة خمسة أيام').durationHint,5);
 const may=fields.infer({},'مدريد 4–8 مايو');
 assert.deepEqual(nextRange(may.tentative,'2026-12-28'),{start:'2027-05-04',end:'2027-05-08'});
 assert.equal(fields.forSubmission(may).startDate,undefined);
});

import {durationNotice,flexibleRequest} from '../mobile/ui/general-entry.cjs';
test('confirmed dates supersede hidden duration without losing the original wording',()=>{
 const text='أسبوع في مدريد من 4 إلى 8 مايو';
 const written=fields.infer({},text);
 assert.match(durationNotice({...written,startDate:'2027-05-04',lastDate:'2027-05-08'}),/5 أيام.*ورد في النص 7 أيام/);
 const form={...written,durationDays:7,startDate:'2027-05-04',lastDate:'2027-05-08'};
 assert.match(durationNotice(form),/5 أيام.*7 أيام/);
 const input=flexibleRequest(form,'request');
 assert.equal(Object.hasOwn(input,'durationDays'),false);
 assert.equal(input.travelerScenario.preferences,text);
 assert.equal(input.endDate,form.lastDate);
 assert.equal(durationNotice({...form,durationDays:5}),'');
 assert.equal(flexibleRequest({...form,lastDate:''},'request').durationDays,7);
 assert.equal(flexibleRequest(written,'request').durationDays,undefined);
});

test('written children never become a couple with zero children',()=>{
 for(const word of ['طفل','طفلين','طفلان','ابني','ابنتي','بنتي','ولدين','بنتين','طفلة','طفلتين','أطفالنا']){
  const text='مع زوجتي و'+word;
  const form=fields.infer({choices:true,children:0},text);
  assert.equal(form.party,'عائلة',word);
  assert.deepEqual(flexibleRequest(fields.forSubmission(form),'id'),{requestId:'id',travelerScenario:{preferences:text}});
 }
});
test('the original Istanbul request survives with and without explicit confirmation',()=>{
 const text='أسافر اسطنبول أسبوعين مع زوجتي وطفلين أعمارهم 4 و7';
 const inferred=fields.infer({choices:true,children:0},text);
 const payload=form=>flexibleRequest(fields.forSubmission(form),'id');
 const expected={requestId:'id',travelerScenario:{preferences:text}};
 assert.deepEqual(payload(inferred),expected);
 assert.equal(inferred.destinationHint,'إسطنبول');
 assert.deepEqual(payload(fields.confirmDestination(inferred)),{...expected,destination:'إسطنبول'});
 assert.deepEqual(inferred.familyHint,{adults:2,children:2,ages:[4,7]});
 const confirmed=fields.manual(inferred,'party',{partySelected:true,...inferred.familyHint});
 assert.deepEqual(payload(confirmed),{...expected,travelers:{adults:2,children:2},activityPreferences:{childAges:[4,7]}});
 assert.deepEqual(fields.infer(confirmed,text+' في الصيف').ages,[4,7]);
 assert.equal(fields.infer(inferred,'بعد أسبوعين مع زوجتي وطفلين').durationHint,null);
 assert.equal(fields.infer(inferred,'مع زوجتي وطفلين أعمارهم ٤ و١٩').familyHint,null);
 assert.deepEqual(fields.infer(inferred,'مع زوجتي وطفلين أعمارهم ٤ و٧').familyHint.ages,[4,7]);
});
test('a year in free text is a calendar hint, never an implicit travel commitment',()=>{
 const fixed=[{date:'2027-05-05',title:'Museum',place:'Museum',start:'10:00',duration:60}];
 const input=form=>flexibleRequest(fields.forSubmission(form),'id');
 for(const text of [
  'لا أريد السفر من 4 إلى 8 مايو 2027',
  'سأكون مشغولاً من 4 إلى 8 مايو 2027، اقترح رحلة بعد ذلك',
  'موعد المؤتمر من 4 إلى 8 مايو 2027 لكن أريد رحلة أطول',
  'رحلة من 4 إلى 8 مايو 2027 أو بعده',
  'رحلة من 4 إلى 8 مايو 2027']){
  const form=fields.infer({choices:true,fixed},text);
  const proposed=nextRange(form.tentative,'2027-01-01');
  assert.deepEqual(proposed,{start:'2027-05-04',end:'2027-05-08'});
  assert.equal(nextRange(form.tentative,'2027-05-05'),null);
  assert.match(form.writtenWhen,/2027.*غير مؤكد/);
  const original=input(form);
  assert.equal(original.travelerScenario.preferences,text);
  assert.equal(Object.hasOwn(original,'startDate'),false);
  assert.equal(Object.hasOwn(original,'endDate'),false);
  assert.equal(original.fixedAppointments[0].start,600);
  const chosen=fields.manual(form,'when',{startDate:proposed.start,lastDate:proposed.end});
  const edited=input(fields.infer(chosen,'من ٢ إلى ٦ يونيو ٢٠٢٨'));
  assert.equal(edited.startDate,proposed.start);
  assert.equal(edited.endDate,proposed.end);
  assert.deepEqual(edited.fixedAppointments,original.fixedAppointments);
 }
});
test('explicit years never roll forward or turn invalid dates into valid trips',()=>{
 const hint=text=>fields.infer({},text).tentative;
 assert.equal(hint('من ٢٧ إلى ٢٩ فبراير ٢٠٢٧'),null);
 const leap=hint('من ٢٧ إلى ٢٩ فبراير ٢٠٢٨');
 assert.equal(nextRange(leap,'2027-01-01').end,'2028-02-29');
 assert.equal(nextRange(leap,'2029-01-01'),null);
});
test('negative and multiline descriptions do not invent passengers',()=>{
 const input=text=>fields.infer({choices:true,children:0},text);
 const cairo='نسافر إلى القاهرة بدون أطفال';
 const couple=fields.manual(input(cairo),'party',{party:'زوجان',partySelected:true,adults:2,children:0});
 assert.deepEqual(flexibleRequest(fields.forSubmission(couple),'id').travelers,{adults:2,children:0});
 const text='أرغب رحلة عائلية مع ابنتي\nمن جدة إلى باريس';
 assert.deepEqual(flexibleRequest(fields.forSubmission(input(text)),'id'),{requestId:'id',travelerScenario:{preferences:text}});
});

test('no written party suggestion sets passenger counts or alters the prose',()=>{
 const cases=['مع زوجتي وعيالي','مع زوجتي ورضيع','مع زوجتي وبنتنا','مع زوجي وابننا',
  'مع زوجتي وتوأم','مع زوجتي وأمي','مع زوجتي وصديقين','مع زوجتي','زوجان','وحدي','مع أصدقائي'];
 for(const text of cases){
  const form=fields.infer({choices:true,children:0},text);
  assert.equal(form.partySelected,false,text);
  assert.deepEqual(flexibleRequest(fields.forSubmission(form),'id'),
   {requestId:'id',travelerScenario:{preferences:text}},text);
 }
});
test('manual party choices survive subsequent edits to the original wording',()=>{
 for(const [party,adults,children] of [['وحدي',1,0],['زوجان',2,0],['عائلة',3,2]]){
  const selection=fields.manual(fields.infer({choices:true},'رحلة'),'party',{party,partySelected:true,adults,children});
  const text='رحلة إلى مدريد مع عيالي';
  const input=flexibleRequest(fields.forSubmission(fields.infer(selection,text)),'id');
  assert.deepEqual(input.travelers,{adults,children});
  assert.equal(input.travelerScenario.preferences,text);
 }
});

test('an explicit written route is offered without silently using the last departure',()=>{
 const text='أرغب رحلة عائلية مع ابنتي\nمن جدة إلى باريس';
 const form=fields.infer({choices:true,origin:'الرياض',originCountry:'السعودية'},text);
 const base={requestId:'id',travelerScenario:{preferences:text}};
 assert.deepEqual(form.routeHint,{origin:'جدة',destination:'باريس'});
 assert.deepEqual(flexibleRequest(fields.forSubmission(form),'id'),base);
 const confirmed=fields.confirmRoute(form);
 assert.deepEqual(flexibleRequest(fields.forSubmission(confirmed),'id'),{...base,origin:'جدة',destination:'باريس'});
 assert.equal(confirmed.routeHint,null);
 const edited=fields.infer(confirmed,'من لندن إلى مدريد');
 assert.equal(edited.origin,'جدة');
 assert.equal(edited.destination,'باريس');
 assert.equal(edited.routeHint,null);
});
test('a departure never becomes a destination and ambiguous routes remain prose',()=>{
 for(const text of ['من جدة إلى زيلامسي','من زيلامسي إلى باريس','من جدة إلى دبي ثم إلى زيلامسي','سأسافر من جدة','من جدة إلى دبي ثم لندن','من جدة إلى دبي ومن دبي إلى جدة','لا أريد السفر من جدة إلى دبي']){
  const form=fields.infer({choices:true,origin:'الرياض'},text);
  assert.equal(form.routeHint,null,text);
  assert.deepEqual(flexibleRequest(fields.forSubmission(form),'id'),{requestId:'id',travelerScenario:{preferences:text}},text);
 }
 const form=fields.infer({origin:'الرياض'},'باريس من ٤ إلى ٨ مايو');
 assert.equal(form.origin,'الرياض');
 assert.equal(form.destinationHint,'باريس');
 assert.equal(form.destination,'');
});
test('edits clear the pending route and cannot be overwritten by a stale confirmation',()=>{
 const pending=fields.infer({},'من جدة الى القاهرة');
 assert.equal(pending.routeHint.destination,'القاهرة');
 assert.equal(fields.infer(pending,'مدريد').routeHint,null);
 const manual=fields.manual(pending,'origin',{origin:'دبي'});
 assert.equal(fields.confirmRoute(manual).origin,'دبي');
 assert.equal(fields.infer(manual,'من جدة إلى باريس').routeHint,null);
 const changed=fields.manual(pending,'destination',{destination:'فيينا'});
 assert.equal(fields.confirmRoute(changed).destination,'فيينا');
});

test('residences, departures and exclusions are never offered as destinations',()=>{
 for(const preferences of ['ساكن في الرياض وأبغى جورجيا','نغادر الرياض إلى باكو','من مدينة جدة إلى باكو','من مطار جدة إلى تبليسي','لا أريد باريس، أبغى مكان هادئ']){
  const form=fields.infer({choices:true},preferences);
  assert.equal(form.destinationHint,null,preferences);
  assert.equal(form.routeHint,null,preferences);
  assert.deepEqual(flexibleRequest(fields.forSubmission(fields.confirmDestination(form)),'id'),
   {requestId:'id',travelerScenario:{preferences}},preferences);
 }
 for(const text of ['نغادر الرياض إلى باكو','من مطار جدة إلى تبليسي','من مدينة جدة إلى باكو']){
  assert.equal(fields.infer({origin:'دبي'},text).origin,'');
 }
});
test('written destination confirmation is optional, current and independent of manual choices',()=>{
 const pending=fields.infer({choices:true,origin:'جدة',manual:{origin:true}},'نسافر إلى القاهرة بدون أطفال');
 assert.equal(pending.destinationHint,'القاهرة');
 const changed=fields.infer(pending,'أبغى باريس');
 assert.equal(changed.destinationHint,'باريس');
 assert.equal(fields.infer(changed,'مكان هادئ').destinationHint,null);
 const chosen=fields.confirmDestination(changed);
 assert.equal(chosen.origin,'جدة');
 assert.equal(chosen.destinationHint,null);
 assert.equal(fields.infer(chosen,'مدريد').destination,'باريس');
 const explore=fields.infer({choices:true,destination:'مدريد',initialDestination:'مدريد',manual:{destination:true}},'باريس');
 assert.equal(explore.destinationHint,null);
 assert.equal(fields.confirmDestination(explore).destination,'مدريد');
 const cleared=fields.manual(changed,'destination',{destination:'',suggestCity:true});
 assert.equal(fields.confirmDestination(cleared).destination,'');
 assert.equal(fields.infer(changed,'من جدة إلى باريس').destinationHint,null);
});
test('a stay in a city can be confirmed without choosing a year or mistaking residence for travel',()=>{
 for(const [preferences,city] of [['أسبوع في مدريد','مدريد'],['من 4 إلى 8 مايو في روما','روما'],['من ٤ إلى ٨ مايو في روما','روما']]){
  const suggested=fields.infer({choices:true},preferences);
  assert.equal(suggested.destinationHint,city);
  const input=form=>flexibleRequest(fields.forSubmission(form),'id');
  const original={requestId:'id',travelerScenario:{preferences}};
  if(city==='مدريد')assert.equal(suggested.durationHint,7);
  else assert.deepEqual(suggested.tentative,{month:5,from:4,to:8});
  assert.deepEqual(input(suggested),original);
  assert.deepEqual(input(fields.confirmDestination(suggested)),{...original,destination:city});
 }
 for(const text of ['ساكن في الرياض','أنا ساكنة في جدة','أعيش في مدريد','مقيم في دبي','سكني في روما','لا أرغب في لندن']){
  assert.equal(fields.infer({},text).destinationHint,null,text);
 }
});

test('deselecting a booking removes its claim from the request and keeps the editable draft',()=>{
 const draft={choices:true,destination:'مدريد',preferences:'أفضّل وسط المدينة',flightNote:'XY',hotelNote:'ABC'};
 const selected=booked=>fields.manual(draft,'booked',{booked});
 const input=form=>flexibleRequest(fields.forSubmission(form),'id').travelerScenario.preferences;
 assert.equal(input(draft),draft.preferences+'\nطيران محجوز · XY\nفندق محجوز · ABC');
 const none=selected([]);
 assert.equal(input(none),draft.preferences);
 assert.equal(fields.bookingSummary(none),'');
 assert.equal(none.flightNote,'XY');
 assert.equal(none.hotelNote,'ABC');
 assert.equal(fields.forSubmission(none).flightNote,undefined);
 assert.equal(fields.forSubmission(none).hotelNote,undefined);
 assert.equal(input(selected(['طيران'])),draft.preferences+'\nطيران محجوز · XY');
 assert.equal(input(selected(['فندق'])),draft.preferences+'\nفندق محجوز · ABC');
 assert.equal(fields.bookingSummary(selected(['فندق'])),'فندق');
 assert.equal(fields.bookingSummary({...selected(['طيران']),flightNote:'  '}),'');
 assert.equal(input(fields.manual(none,'booked',{booked:['طيران','فندق']})),input(draft));
});
test('the fixed appointment stays in the summary and payload until explicitly removed',()=>{
 const form={choices:true,destination:'مدريد',booked:[],fixed:[
  {date:'2027-05-05',title:'Museum',place:'Museum',start:'10:00',duration:60}]};
 assert.equal(fields.bookingSummary(form),'موعد ثابت · 1');
 assert.deepEqual(flexibleRequest(fields.forSubmission(form),'id').fixedAppointments,
  [{date:'2027-05-05',title:'Museum',place:'Museum',start:600,duration:60}]);
 assert.equal(fields.bookingSummary({...form,fixed:[]}), '');
});

test('short stays are durations, but a departure offset alone is not a stay',()=>{
 for(const [text,days] of [['بعد أسبوع لمدة يومين',2],['ليوم واحد في دبي',1],['يومان في جدة',2],
  ['بعد يومين لمدة ٣ أيام',3],['يوم واحد في الرياض',1],['لمدة ليلتين',undefined],
  ['بعد يومين',undefined],['قبل يوم واحد',undefined],['خلال يومين',undefined],['يوم الجمعة',undefined],['بعد أسبوع أو أسبوعين',undefined],['٣ أيام أو أكثر',undefined],['بعد مرور يومين',undefined]]){
  const form=fields.infer({choices:true},text);
  const input=flexibleRequest(fields.forSubmission(form),'id');
  assert.equal(form.durationHint,days??null,text);
  assert.equal(Object.hasOwn(input,'durationDays'),false,text);
  assert.equal(input.travelerScenario.preferences,text);
 }
});
test('ranges, alternatives and separate city stays never become a single fixed trip length',()=>{
 const original=fields.infer({choices:true},'٥ أيام في مدريد');
 for(const text of ['من ٣ إلى ٥ أيام','بين ثلاثة وخمسة أيام','٣ أو ٤ أيام','٣–٥ أيام','٣ - ٥ أيام',
  'أسبوع أو أسبوعين','٣ أيام في مدريد و٤ أيام في برشلونة','يومين في دبي ويومين في أبوظبي',
  'أسبوع في مدريد ثم ٣أيام في برشلونة','ما بين يومين وأسبوع',
  'من يوم إلى ٣ أيام','أسبوع ونصف','يومين ونص','أسبوع إلا يوم','مدريد ٣.٥ أيام','مدة 3,5 أيام',
  'أقل من ٥ أيام','أكثر من أسبوع','٥ أيام على الأقل','٤ أيام بحد أقصى','أسبوعين تقريبًا','حوالي ٣ أيام']){
  const form=fields.infer(original,text);
  assert.equal(form.durationHint,null,text);
  const input=flexibleRequest(fields.forSubmission(form),'id');
  assert.equal(Object.hasOwn(input,'durationDays'),false,text);
  assert.equal(input.travelerScenario.preferences,text);
  const manual=fields.manual(form,'durationDays',{durationDays:4});
  assert.equal(fields.infer(manual,text+' مع العائلة').durationDays,4);
 }
});

test('only deliberate duration choices bind the trip, even when they match the hint',()=>{
 for(const text of ['لا تتجاوز ٥ أيام','بحدود ٥ أيام','رحلة بعد المؤتمر الذي يستمر ٥ أيام','رحلة لمدة ٥ أيام']){
  const form=fields.infer({choices:true},text);
  assert.equal(form.durationHint,5);
  const input=f=>flexibleRequest(fields.forSubmission(f),'id');
  assert.deepEqual(input(form),{requestId:'id',travelerScenario:{preferences:text}});
  for(const durationDays of [5,2,null]){
   const chosen=fields.manual(form,'durationDays',{durationDays});
   const updated=fields.infer(chosen,text+' ثم أسبوع');
   assert.equal(input(updated).durationDays,durationDays??undefined);
   assert.equal(input(updated).travelerScenario.preferences,text+' ثم أسبوع');
  }
 }
});
