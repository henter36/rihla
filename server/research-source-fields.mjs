import {candidateBudget} from './research-model-budget.mjs';
import {MAX_SOURCE_REQUESTS} from './research-source-budget.mjs';
// Field-level observations from already downloaded source excerpts.
// No network, no LLM, no itinerary mutation, no organizer authority inference.
import {placeAccessObservations,reportedAccessBlocks} from './research-place-access.mjs';
const tidy=s=>typeof s==='string'?s.trim().replace(/\s+/g,' '):'';
const norm=s=>tidy(s).normalize('NFKC').replace(/[’‘ʼ]/g,"'").toLowerCase();
const iso=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const date=(y,m,d)=>{const s=String(y).padStart(4,'0')+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');return iso(s)?s:null};
const localDate=s=>{const m=/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(s);return iso(s)?s:m?date(m[3],m[2],m[1]):null};
const months=['gener enero january','febrer febrero february','març marzo march','abril april','maig mayo may','juny junio june','juliol julio july','agost agosto august','setembre septiembre september','octubre october','novembre noviembre november','desembre diciembre december'];
const weekdays=[/\b(?:diumenges?|domingos?|sundays?)\b/i,/\b(?:dilluns|lunes|mondays?)\b/i,/\b(?:dimarts|martes|tuesdays?)\b/i,/\b(?:dimecres|miércoles|miercoles|wednesdays?)\b/i,/\b(?:dijous|jueves|thursdays?)\b/i,/\b(?:divendres|viernes|fridays?)\b/i,/\b(?:dissabtes?|sábados?|sabados?|saturdays?)\b/i];
const DAY_WORD=weekdays.map(r=>r.source).join('|');
const dayPattern=new RegExp('^(?:'+DAY_WORD+')$','i');
const weak=/aprox|approx|previst|prevista|estimad|expected|may vary|pot variar|subject|excepte|except|festiu|festivo|holiday|tancat|cerrado|closed/i;
const timeRange=/^([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?:h)?\s*[-–—]\s*([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?:h)?$/i;
const min=s=>Number(s.slice(0,2))*60+Number(s.slice(3));
const label=/^(Lloc|Lugar|Location|Dates?|Fechas?|Horari|Horaris|Horario|Hours|Last entry|Last admission|Último acceso|Última entrada|Darrera entrada|Darrer accés|Preu|Precio|Price|Reserva|Reserves|Booking|Inscripció|Inscripcions|Inscripción)\s*:\s*(.+)$/i;
function names(card){
 const n=tidy(card.name),a=n.match(/^(.+?)\s+\(([\p{Script=Arabic}][\s\S]*)\)$/u);
 return [n,...(a&&a[1].length>=8&&!/[\/|]/.test(a[1])?[a[1]]:[])].filter(Boolean);
}
function canonical(raw){
 try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port)return null;u.hash='';for(const k of [...u.searchParams.keys()])if(/^utm_/i.test(k))u.searchParams.delete(k);return u.href;}catch{return null;}
}
const mixed=/\n\s*(?:Notes\s*(?:\/|:)|If you want|Important notes|ملاحظات مهمة)/i;
function relatedSources(card){
 return new Set([...(card.sources??[]),...(card.sourceReview?.observations??[]).filter(o=>!mixed.test(o.evidence??'')).flatMap(o=>o.sources??[])].map(s=>canonical(s.url)).filter(Boolean));
}
function history(url,input){
 // Deliberately conservative: a year in a municipal annual report filename
 // is the reporting period, not the fetch date. Other URLs are not dated.
 const m=/(?:memoria|memòria|annual[-_ ]?report|informe[-_ ]?anual)[^/?#]{0,90}?(20\d{2})(?:[^0-9]|$)/i.exec(url);
 return m&&Number(m[1])<Number(input.startDate.slice(0,4))?Number(m[1]):null;
}
function recurrence(value){
 if(weak.test(value))return null;
 // Accept a list of weekday names and explicit recurrence words only.
 // Never interpret a date-specific agenda as a recurring rule.
 const stripped=norm(value).replace(/\b(?:tots?|els|les|cada|todos?|los|las|every|on|and|i|y|e)\b/g,' ').replace(/[,.;/&]/g,' ').trim();
 const tokens=stripped.split(/\s+/).filter(Boolean);
 if(!tokens.length||!tokens.every(t=>dayPattern.test(t)))return null;
 return weekdays.flatMap((r,i)=>r.test(value)?[i]:[]);
}
function explicitAgendaDate(line){
 const m=/^(?:De\s+)?(?:diumenge|dilluns|dimarts|dimecres|dijous|divendres|dissabte|domingo|lunes|martes|miércoles|jueves|viernes|sábado),?\s*(\d{1,2})\s+de\s+([\p{L}]+)\s+(?:de\s+)?(\d{4})(?:\s+([01]?\d|2[0-3]):([0-5]\d))?/iu.exec(line);
 if(!m)return null;
 const month=months.findIndex(s=>s.split(' ').includes(norm(m[2])));
 if(month<0)return null;
 const d=date(m[3],month+1,m[1]);if(!d)return null;
 return {date:d,start:m[4]!==undefined?m[4].padStart(2,'0')+':'+m[5]:null};
}
function observationsFor(match,page,card,input){
 if(typeof match.context!=='string'||typeof match.matchedName!=='string'||!names(card).some(n=>norm(n)===norm(match.matchedName)))return [];
 const name=norm(match.matchedName),lines=match.context.split(/\r?\n/).map(tidy).filter(Boolean),out=[];
 const reportedYear=history(page.url,input);
 const base={url:page.url,sha256:page.sha256??null,retrievedAt:page.retrievedAt??null,page:match.page??null,matchedName:match.matchedName,sourcePeriodYear:reportedYear,authority:'not_established',status:'direct_text_observation'};
 const add=(field,value,evidence,scope)=>out.push({...base,field,value,evidence,scope});
 // A row bounded by two explicit date fragments is handled separately.
 // The all-day phrase is not converted into 24-hour venue access.
 if(page.format==='pdf'&&match.venueOnSameLine===true){
  const i=lines.findIndex(l=>norm(l)===norm(match.excerpt));
  const row=lines[i]??'';
  if(i>0&&norm(row).startsWith(name)&&tidy(card.place)&&norm(row).includes(norm(card.place))&&/\b(?:tot el dia|todo el día|all day)\b/i.test(row)){
   const a=/^(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\s*[-–—]$/.exec(lines[i-1]);
   const b=localDate(lines[i+1]??''),from=a?localDate(a[1]):null;
   if(from&&b&&from<=b){
    const evidence=lines.slice(i-1,i+2).join('\n');
    add('dateRange',{from,to:b},evidence,'explicit_pdf_row_candidate');
    add('allDayDisplay',true,row,'explicit_pdf_row_candidate');
    add('venue',card.place,row,'explicit_pdf_row_candidate');
   }
  }
 }
 // Only forward from a standalone activity heading. Never use a label
 // before it (e.g. the previous market's phone, hours or organizer).
 const h=lines.findIndex(l=>norm(l)===name);
 if(h<0)return out;
 for(const observation of placeAccessObservations(card,lines,h))add(observation.field,observation.value,lines.slice(h,h+8).join('\n'),'labeled_access_observation');
 let labelsStarted=false,descriptionUsed=false;
 for(let i=h+1;i<Math.min(lines.length,h+8);i++){
  const line=lines[i],m=label.exec(line);
  if(m){
   labelsStarted=true;const k=norm(m[1]),value=m[2];
   const evidence=lines.slice(h,i+1).join('\n');
   if(['lloc','lugar','location'].includes(k))add('venue',value,evidence,'labeled_section_candidate');
   else if(['date','dates','fecha','fechas'].includes(k)){
    const days=recurrence(value);
    if(days?.length)add('weeklyRecurrence',days,evidence,'general_rule_not_date_confirmation');
    else {const d=localDate(value);if(d)add('specificDate',d,evidence,'explicit_date_candidate');}
   }else if(['horari','horaris','horario','hours'].includes(k)){
    const t=timeRange.exec(value);
    if(t&&!weak.test(value)){
     const start=t[1].padStart(2,'0')+':'+t[2],end=t[3].padStart(2,'0')+':'+t[4];
     if(min(end)>min(start))add('openingHours',{start,end},evidence,'labeled_section_candidate');
    }else if(/^(?:tot el dia|todo el día|all day)$/i.test(value))add('allDayDisplay',true,evidence,'labeled_section_candidate');
   }else if(['last entry','last admission','último acceso','última entrada','darrera entrada','darrer accés'].includes(k)){
    const t=/^([01]?\d|2[0-3])[:.]([0-5]\d)$/.exec(value);
    add('lastEntry',t?t[1].padStart(2,'0')+':'+t[2]:null,evidence,'labeled_section_candidate');
   }else if(['preu','precio','price'].includes(k)){
    const p=/^(\d+(?:[.,]\d{1,2})?)\s*(€|EUR)$/i.exec(value);
    if(/^(?:gratuït|gratuïta|gratis|free|entrada lliure|entrada gratuita)$/i.test(value))add('reportedPrice',{amount:'0',currency:null,freeEntry:true},evidence,'published_price_observation');
    else if(p)add('reportedPrice',{amount:p[1].replace(',','.'),currency:'EUR',freeEntry:false},evidence,'published_price_observation');
   }else add('bookingNote',value.slice(0,250),evidence,'published_booking_note_only');
   continue;
  }
  const agenda=explicitAgendaDate(line);
  if(agenda){add('specificDate',agenda.date,lines.slice(h,i+1).join('\n'),'explicit_agenda_instance');if(agenda.start)add('eventStart',agenda.start,lines.slice(h,i+1).join('\n'),'explicit_agenda_instance');break;}
  // Exact venue or one descriptive paragraph before labels; stop at any
  // unlabelled row after labels to avoid leaking next activity's fields.
  if(!labelsStarted&&tidy(card.place)&&norm(line)===norm(card.place)){add('venue',line,lines.slice(h,i+1).join('\n'),'heading_and_venue_candidate');continue;}
  if(!labelsStarted&&!descriptionUsed&&line.length>=70&&line.length<=900&&!/^[^:]{1,40}:/.test(line)){descriptionUsed=true;continue;}
  break;
 }
 return out;
}
function tripDays(input){
 const days=[];for(let t=Date.parse(input.startDate);t<=Date.parse(input.endDate)&&days.length<45;t+=86400000)days.push(new Date(t).toISOString().slice(0,10));return days;
}
export function attributeSourceFields(saved,inspection){
 const input=saved?.input,result=saved?.result,report=inspection?.result??inspection;
 if(!iso(input?.startDate)||!iso(input?.endDate)||input.startDate>input.endDate||Date.parse(input.endDate)-Date.parse(input.startDate)>=45*86400000||!Array.isArray(result?.cards)||report?.status!=='direct_source_inspection'||!Array.isArray(report.pages))throw Error('INVALID_SAVED_SOURCE_EVIDENCE');
 const cards=[...result.cards,...(result.supplementalCandidates??[])].slice(0,candidateBudget(saved.modelBudgetProfile).total),days=tripDays(input),rejected=[];
 const activities=cards.map(card=>{
  const allowed=relatedSources(card),fields=[];
  for(const page of report.pages.slice(0,MAX_SOURCE_REQUESTS)){
   if(page.status!=='retrieved')continue;
   for(const a of (page.activities??[]).filter(a=>a.activityId===card.id)){
    if(!allowed.has(canonical(page.url))){rejected.push({activityId:card.id,reason:'UNRELATED_SOURCE'});continue;}
    for(const m of (a.textEvidence?.matches??[]).slice(0,4)){
     for(const f of observationsFor(m,page,card,input)){
      if(!fields.some(x=>x.url===f.url&&x.field===f.field&&JSON.stringify(x.value)===JSON.stringify(f.value)))fields.push(f);
     }
    }
   }
  }
  const candidates=new Set(),pastOrOutside=[];
  const excluded=new Set([...(card.calendar?.excludedDates??[]),...(card.sourceReview?.excludedDates??[]),...(card.sourceReview?.conflicts??[])]);
  for(const f of fields){
   if(f.field==='specificDate'&&!days.includes(f.value))pastOrOutside.push(f.value);
   if(f.sourcePeriodYear!==null)continue;
   if(f.field==='dateRange')days.filter(d=>d>=f.value.from&&d<=f.value.to).forEach(d=>candidates.add(d));
   if(f.field==='weeklyRecurrence')days.filter(d=>f.value.includes(new Date(d+'T12:00:00Z').getUTCDay())).forEach(d=>candidates.add(d));
   if(f.field==='specificDate'&&days.includes(f.value))candidates.add(f.value);
  }
  const currentFields=fields.filter(f=>f.sourcePeriodYear===null);
  for(const d of days){if(reportedAccessBlocks(currentFields,d))excluded.add(d);}
  const disagreements=['weeklyRecurrence','dateRange','openingHours','placeAccess','reportedAccessCoordinates'].filter(k=>new Set(fields.filter(f=>f.field===k&&f.sourcePeriodYear===null).map(f=>JSON.stringify(f.value))).size>1);
  const candidateDates=disagreements.length||card.sourceReview?.identityReviewRequired?[]:[...candidates].filter(d=>!excluded.has(d)).sort();
  return {activityId:card.id,name:card.name,status:fields.length?'direct_field_evidence_pending_review':'no_attributed_fields',fields,candidateDates,excludedDates:[...excluded].sort(),outsideTripDates:[...new Set(pastOrOutside)].sort(),conflictingFields:disagreements,scheduleConfirmed:false,organizerConfirmed:false,bookingConfirmed:false};
 });
 return {status:'historical_source_field_audit',providerRequests:0,sourceRequests:0,canApprove:false,activities,rejected,summary:{activitiesWithFields:activities.filter(a=>a.fields.length).length,activitiesWithDateCandidates:activities.filter(a=>a.candidateDates.length).length,fieldObservations:activities.reduce((n,a)=>n+a.fields.length,0),confirmedActivities:0},note:'المعلومات ملاحظات من نصوص المصادر المحفوظة. نمط التكرار ليس تأكيدًا ليوم محدد؛ العرض طوال اليوم لا يعني فتح موقع مغلق 24 ساعة. الوثائق التاريخية لا تولد تواريخ جديدة. لا تغيير للبرنامج أو اعتماد للحجوزات.'};
}
