// Read-only evidence for acceptance of a native answer. Counts describe
// what the model supplied, not independently verified facts or readiness.
const flightModes=new Set(['flight','air','plane','airplane','طيران','طائرة','جوي','رحلة جوية','رحلة طيران']);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const text=value=>typeof value==='string'&&value.trim().length>0;

// Presentation may add IDs, links, review or cost fields, but must not
// change an original value or omit/reorder an original array entry.
function originalFieldsMatch(original,projection){
 if(Array.isArray(original)){
  return Array.isArray(projection)&&original.length===projection.length&&
   original.every((value,index)=>originalFieldsMatch(value,projection[index]));
 }
 if(object(original)){
  return object(projection)&&Object.keys(original).every(key=>
   Object.hasOwn(projection,key)&&originalFieldsMatch(original[key],projection[key]));
 }
 return Object.is(original,projection);
}
function prices(rows,key){
 const given=rows.map(row=>row[key]).filter(price=>price!==null);
 return {pricesProvided:given.length,pricesUnknown:rows.length-given.length,
  pricesZero:given.filter(price=>price.amount===0).length,
  pricesWithoutObservedAt:given.filter(price=>!text(price.observedAt)).length};
}
function segmentCounts(segment){
 const options=segment===null?[]:[segment.recommended,...segment.alternatives].filter(Boolean);
 return {segmentProvided:segment!==null,options:options.length,alternatives:segment?.alternatives.length??0,
  // Free-text modes are not inferred from carrier names or routes.
  flightOptions:options.filter(option=>flightModes.has(option.mode?.trim().toLowerCase())).length,
  ...prices(options,'price'),departuresUnknown:options.filter(option=>option.departure===null).length,
  arrivalsUnknown:options.filter(option=>option.arrival===null).length,
  durationsUnknown:options.filter(option=>option.durationMinutes===null).length};
}
function lodgingCounts(lodging){
 const options=lodging.flatMap(group=>group.options);
 return {groups:lodging.length,options:options.length,groupsWithoutOptions:lodging.filter(group=>group.options.length===0).length,
  ...prices(options,'pricePerNight'),addressesUnknown:options.filter(option=>option.address===null).length};
}
function evidenceCounts(answer){
 const totals={claims:0,withSource:0,publishedWithoutSource:0,unknown:0};
 function visit(value){
  if(Array.isArray(value)){
   value.forEach(item=>visit(item));
   return;
  }
  if(!object(value))return;
  // Only a schema Evidence record has a claim; price basis is not evidence.
  if(Object.hasOwn(value,'claim')){
   totals.claims++;
   if(text(value.url))totals.withSource++;
   else if(value.basis==='published')totals.publishedWithoutSource++;
   if(value.basis==='unknown')totals.unknown++;
   return;
  }
  Object.values(value).forEach(item=>visit(item));
 }
 visit(answer);
 return totals;
}
export function nativeAnswerContentDiagnostics(answer,view){
 const schedule=answer.days.flatMap(day=>day.schedule),ideas=answer.days.flatMap(day=>day.optionalIdeas);
 return {originalFieldsPreserved:originalFieldsMatch(answer,view),
  travel:{outbound:segmentCounts(answer.outbound),return:segmentCounts(answer.return),intercity:answer.intercity.map(segment=>segmentCounts(segment))},
  lodging:lodgingCounts(answer.lodging),
  program:{entries:schedule.length,optionalIdeas:ideas.length,reportedUnknowns:answer.unresolved.length,
   scheduledPrices:prices(schedule,'price'),optionalPrices:prices(ideas,'price')},
  evidence:evidenceCounts(answer)};
}
