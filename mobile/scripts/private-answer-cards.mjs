// Check the same projected values the traveler receives. Never log card text.
import assert from 'node:assert/strict';
import {copy} from '../ui/answer-copy.cjs';
import {modeLabel,localStamp,localText,safeLink} from '../ui/traveler-answer.cjs';

const clean=s=>s.replace(/[\s\u200e\u200f\u2066-\u2069]/g,'');
function has(text,value){
 if(value)assert.ok(clean(text).includes(clean(copy(value).text)),'Missing card field');
}
function dateFields(value){
 const {date,clock}=localStamp(value);
 return [date,clock];
}
function placeFields(item){
 return item?[item.name,item.address,item.city,item.country]:[];
}
function travelFields(item){
 return [modeLabel(item.mode),item.carrier,item.serviceNumber,...dateFields(item.departure),
  ...dateFields(item.arrival),...item.connections,...placeFields(item.departurePlace),...placeFields(item.arrivalPlace)];
}
function lodgingFields(item){
 return [item.name,item.area,item.address,item.room||'غير محددة'];
}
function entryFields(item){
 const fields=[item.title,item.description,...placeFields(item.place),...placeFields(item.from),...placeFields(item.to)];
 if(item.kind==='transport')fields.push(modeLabel(item.mode));
 if(item.start&&item.end)fields.push(localText(item.start)+' — '+localText(item.end));
 else fields.push(localText(item.start),localText(item.end));
 return fields;
}
const priceBasis={published:'منشور',estimate:'تقديري',traveler:'من المسافر',unknown:'غير محسوم'};
function checkPrice(actual,price){
 if(!price){
  assert.ok(actual==null,'Unexpected price');
  return;
 }
 const observed=localText(price.observedAt)||'تاريخ الرصد غير معروف';
 const expected=[price.amount+' '+price.currency,price.unit,priceBasis[price.basis],observed].filter(Boolean).join(' · ');
 // Avoid echoing private prices on mismatch. Preserve the number and unit boundaries.
 const normalize=s=>s.replace(/[\u200e\u200f\u2066-\u2069]/g,'').replace(/\s+/g,' ').trim();
 assert.ok(typeof actual==='string'&&normalize(actual)===normalize(expected),'Price line mismatch');
}
export function checkCards(cards,items,fields){
 assert.equal(cards.length,items.length,'Card count mismatch');
 for(const [i,item] of items.entries()){
  const {text,booking,sourceLinks=0}=cards[i];
  assert.equal(cards[i].otherLinks??0,0,'Unexpected card link');
  assert.equal(sourceLinks,0,'Unexpected source link in card');
  for(const value of [...fields(item),item.note])has(text,value);
  checkPrice(cards[i].priceText,item.pricePerNight??item.price);
  assert.equal(booking,!!safeLink(item.bookingUrl),'Booking link mismatch');
 }
 return cards.reduce((sum,card)=>sum+(card.sourceLinks??0),0);
}
async function cards(program,id){
 return program.getByTestId(id).evaluateAll(nodes=>nodes.map(node=>({
  text:node.innerText,
  priceText:node.querySelector('[data-testid="listed-price"]')?.innerText,
  sourceLinks:node.querySelectorAll('[data-testid="inline-source"][role="link"]').length,
  otherLinks:node.querySelectorAll(':is([role="link"],a):not([data-testid="inline-source"],[data-testid="booking-link"])').length,
  booking:node.querySelector('[data-testid="booking-link"][role="link"]')?.innerText.trim()==='رابط الحجز'
 })));
}
export async function checkSummary(program,view){
 const segments=[view.outbound,...view.intercity,view.return].filter(Boolean);
 const travel=segments.flatMap(s=>[s.recommended,...s.alternatives].filter(Boolean));
 const lodging=view.lodging.flatMap(s=>s.options);
 const travelSources=checkCards(await cards(program,'travel-option'),travel,travelFields);
 const staySources=checkCards(await cards(program,'lodging-option'),lodging,lodgingFields);
 const text=await program.innerText();
 for(const value of [...view.unresolved,...view.notes,view.question])has(text,value);
 if(!view.outbound)has(text,'الذهاب · غير محدد');
 if(!view.return)has(text,'العودة · غير محدد');
 if(!view.lodging.length)has(text,'المبيت غير محدد');
 return {travelSources,staySources,entrySources:0,ideaSources:0,optionalIdeas:0,travelOptions:travel.length,stayOptions:lodging.length,unknowns:view.unresolved.length,
  days:view.days.length,entries:view.days.reduce((n,day)=>n+day.schedule.length,0)};
}
export async function checkDay(program,day){
 const sources=checkCards(await cards(program,'schedule-entry'),day.schedule,entryFields);
 const ideas=await cards(program,'optional-idea');
 const links=checkCards(ideas,day.optionalIdeas??[],entryFields);
 if(!day.schedule.length)has(await program.innerText(),'اليوم غير مكتمل');
 return {entrySources:sources,ideaSources:links,optionalIdeas:ideas.length};
}
export function journeyStatus(proof){
 if(proof.blocked)return 'save_blocked';
 if(!proof.previouslySaved&&!proof.saved)return 'not_saved';
 if(!proof.reopened)return 'not_reopened';
 if(proof.edited||proof.editReason==='no_candidate')return 'passed';
 return 'no_verified_edit';
}
