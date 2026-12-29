import assert from 'node:assert/strict';
import test from 'node:test';
import {chooseDate,rangeMark} from '../mobile/ui/range-calendar.cjs';
import {range} from '../mobile/ui/general-entry.cjs';
import {cityArt,placeArt} from '../mobile/ui/local-art.cjs';
import {cover} from '../mobile/ui/visit-media.cjs';
import {choices,stayEstimate,comparison,sourcesFor} from '../mobile/ui/offer-cards.cjs';
import {optionSources} from '../mobile/scripts/general-model-details.mjs';

test('a single inclusive calendar crosses New Year and never keeps a reversed period',()=>{
 const start='2027-12-31',end='2028-01-03';
 const when={start,end};
 const form=range({},when);
 assert.equal(form.days,4);
 assert.equal(rangeMark(when,start),'edge');
 assert.equal(rangeMark(when,'2028-01-01'),'inside');
 assert.equal(rangeMark(when,end),'edge');
 assert.equal(rangeMark(when,'2028-01-04'),null);
 assert.deepEqual(chooseDate(when,'end','2027-12-30'),{change:{start:'2027-12-30',end:null},next:'end'});
 assert.deepEqual(chooseDate(when,'start','2028-01-04').change,{start:'2028-01-04',end:null});
 assert.equal(range(form,chooseDate(when,'end',start).change).days,1);
 assert.equal(range(form,{start:null,end:null}).days,null);
});
test('V32 landmark photos require matching city, zone, place and exact street, never a title or citation',()=>{
 const visit={city:'مدريد',zone:'Europe/Madrid',place:'متحف البرادو',address:'Paseo del Prado s/n, 28014 Madrid'};
 assert.equal(cityArt(visit.city,visit.zone),'madrid');
 assert.equal(placeArt(visit),'prado');
 for(const patch of [{place:null,title:visit.place},{address:null},{address:'Paseo del Prado s/n, 28014 Madrid Annex'},{city:'باريس'},{zone:'Europe/Paris'}]){
  assert.equal(placeArt({...visit,...patch}),null);
 }
 assert.equal(placeArt({...visit,city:'برشلونة',place:'Museu Picasso',address:'Carrer de Montcada, 15-23'}),'picasso');
});
test('a trusted hotel cover has its own subject and expiry',()=>{
 const subject={groupId:'group',optionId:'hotel'};
 const media={...subject,itemId:'venue:'+'b'.repeat(64),identityVerified:true,displayImages:[{
  url:'https://example.invalid/hotel',attribution:'Editor',licenseLabel:'License',referrerPolicy:'no-referrer',
  delivery:'remote_only',validUntil:'2027-02-01T00:00:00Z'}]};
 assert.ok(cover([media],subject,0));
 assert.equal(cover([media],subject,Date.parse('2027-02-01')),null);
 assert.equal(cover([media],{...subject,groupId:'other'},0),null);
 assert.equal(cover([media],{visitId:'hotel',dayId:'group'},0),null);
});
test('per-room estimates do not aggregate unknown units or other offers',()=>{
 const group={nights:['2027-01-01','2027-01-02']};
 const price={amount:75.5,currency:'EUR',unit:'room'};
 assert.match(stayEstimate(group,price),/151 EUR للغرفة/);
 assert.equal(stayEstimate(group,{...price,unit:'unknown'}),null);
 assert.equal(stayEstimate(group,null),null);
});
test('alternatives do not inherit flight evidence or overwrite the proposed stay',()=>{
 const cited=path=>({citations:[{url:'https://example.invalid/'+path}]});
 const segment={id:'leg',mode:'flight',costEvidence:cited('flight'),alternatives:[{mode:'rail',costEvidence:cited('rail')}]};
 const group={id:'stay',chosenOptionId:'one',options:[{id:'one'},{id:'two',identity:cited('hotel')}]};
 const j={outbound:{segment},intercity:[],return:{segment:null},lodging:[group]};
 const before=structuredClone(j);
 const journey={optionSources:optionSources(j)};
 const [travel]=choices({segment,lines:['city','time','flight','rail']});
 assert.deepEqual(travel.items[0].lines,['city','time','flight']);
 assert.deepEqual(sourcesFor(journey,travel,1),['https://example.invalid/rail']);
 const [stay]=choices({groups:[group],lines:['one','two']});
 assert.deepEqual(sourcesFor(journey,stay,0),[]);
 assert.deepEqual(sourcesFor(journey,stay,1),['https://example.invalid/hotel']);
 const data=new Map();
 const storage=()=>({getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)});
 const saved=comparison('request',stay,storage);
 saved.write(1);
 assert.equal(comparison('request',stay,storage).read(),1);
 assert.equal(comparison('other',stay,storage).read(),null);
 saved.write(null);
 assert.equal(saved.read(),null);
 assert.deepEqual(j,before);
});

test('V32 accepts two exact names for one landmark only with the original location checks',()=>{
 const visit={city:'مدريد',zone:'Europe/Madrid',place:'متحف برادو (Museo Nacional del Prado)',address:'Paseo del Prado s/n, 28014 Madrid'};
 assert.equal(placeArt(visit),'prado');
 assert.equal(placeArt({...visit,place:'Museo del Prado (متحف البرادو)'}),'prado');
 for(const place of ['متحف برادو (Plaza Mayor)','المقهى (Museo del Prado)','متحف برادو (Museo del Prado) الفرع الثاني',
  'متحف برادو ((Museo del Prado))','متحف برادو (Museo del Prado) (Plaza Mayor)','متحف برادو ()']){
  assert.equal(placeArt({...visit,place}),null);
 }
 for(const patch of [{address:null},{address:'Paseo del Prado s/n, 28014 Madrid Annex'},{city:'برشلونة'},{zone:'Europe/Paris'}]){
  assert.equal(placeArt({...visit,...patch}),null);
 }
});
