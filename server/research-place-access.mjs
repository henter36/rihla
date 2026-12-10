// Narrow observations from an exact activity/venue section. A label is
// evidence to review, not proof of unrestricted or safe public access.
import {coordinates} from './routing-point.mjs';
const clean=s=>typeof s==='string'?s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
const iso=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const keys=new Map([
 ['hours','other'],['horari','other'],['horaris','other'],['horario','other'],['ساعات العمل','other'],['date','other'],['dates','other'],['fechas','other'],['price','other'],['preu','other'],['precio','other'],['booking','other'],['reserva','other'],
 ['location','venue'],['lloc','venue'],['lugar','venue'],['الموقع','venue'],
 ['visit type','visit_mode'],['tipo de visita','visit_mode'],['tipus de visita','visit_mode'],['نوع الزيارة','visit_mode'],
 ['access','access'],['accés','access'],['acceso','access'],['الدخول','access'],
 ['access point','entrance'],['entrance','entrance'],['punt d’accés','entrance'],["punt d'accés",'entrance'],['entrada','entrance'],['نقطة الدخول','entrance'],
 ['entrance coordinates','point'],['access point coordinates','point'],['coordenades de l’entrada','point'],["coordenades de l'entrada",'point'],['coordenadas de entrada','point'],['إحداثيات المدخل','point'],
 ['closure dates','closure'],['dates de tancament','closure'],['fechas de cierre','closure'],['تواريخ الإغلاق','closure']
]);
const daylightAccessValues=new Set(['public access during daylight hours','accés públic durant les hores de llum','acceso público durante las horas de luz','دخول عام خلال ساعات النهار']);
const accessStates=new Map([
 ['public access','public_access_reported'],['accés públic','public_access_reported'],['acceso público','public_access_reported'],['دخول عام','public_access_reported'],
 ['private access','restricted_access_reported'],['accés privat','restricted_access_reported'],['acceso privado','restricted_access_reported'],['دخول خاص','restricted_access_reported'],
 ['permit required','restricted_access_reported'],['permís obligatori','restricted_access_reported'],['permiso obligatorio','restricted_access_reported'],['يتطلب تصريحًا','restricted_access_reported']
]);
const visitModes=new Map([
 ['self-guided visit','self_guided_reported'],['visita libre','self_guided_reported'],['visita lliure','self_guided_reported'],['زيارة ذاتية','self_guided_reported'],
 ['guided tour only','mandatory_session_reported'],['solo visita guiada','mandatory_session_reported'],['només visita guiada','mandatory_session_reported'],['جولة بإرشاد إلزامي','mandatory_session_reported'],
 ['mountain route','sensitive_duration_reported'],['ruta de montaña','sensitive_duration_reported'],['ruta de muntanya','sensitive_duration_reported'],['مسار جبلي','sensitive_duration_reported']
]);
function visitModeObservations(values){
 return [...(values.get('visit_mode')??[])].flatMap(value=>{
  const mode=visitModes.get(clean(value));
  return mode?[{field:'reportedVisitMode',value:mode}]:[];
 });
}
function range(value){
 // Tokenize once; no search for a separator using repeated whitespace backtracking.
 const parts=value.trim().split(/\s+/);
 if(parts.length===1&&iso(parts[0]))return {from:parts[0],to:parts[0]};
 if(parts.length===3&&['-','–','—'].includes(parts[1])&&iso(parts[0])&&iso(parts[2])&&parts[0]<=parts[2])return {from:parts[0],to:parts[2]};
 return null;
}
function publishedPoint(value){
 const parts=(value??'').split(',').map(s=>s.trim());
 if(parts.length!==2||!parts.every(s=>/^-?\d+(?:\.\d+)?$/.test(s)))return null;
 return coordinates({latitude:Number(parts[0]),longitude:Number(parts[1])});
}
function section(lines,h){
 const values=new Map();
 for(const line of lines.slice(h+1,h+8)){
  const i=line.indexOf(':');
  if(i<1)break;
  const k=keys.get(clean(line.slice(0,i))),v=line.slice(i+1).trim();
  // Stop at unknown/new sections rather than borrowing another venue's facts.
  if(!k||!v)break;
  if(k==='other')continue;
  const entries=values.get(k)??new Set();
  entries.add(v);values.set(k,entries);
 }
 return values;
}
function uniqueValue(values,key){
 const list=[...(values.get(key)??[])];
 return list.length===1?list[0]:null;
}
function entranceObservations(card,v){
 const entrance=uniqueValue(v,'entrance');
 if(!entrance||clean(entrance)===clean(card.place)||/^https?:/i.test(entrance))return [];
 const out=[{field:'reportedAccessPoint',value:entrance}],points=v.get('point')??[];
 for(const raw of points){
  const point=publishedPoint(raw);
  if(point)out.push({field:'reportedAccessCoordinates',value:{name:entrance,...point}});
 }
 return out;
}
export function placeAccessObservations(card,lines,h){
 if(!['place','event'].includes(card.kind)||h<0)return [];
 const v=section(lines,h);
 if(!clean(card.place)||clean(uniqueValue(v,'venue'))!==clean(card.place))return [];
 const out=visitModeObservations(v);
 // Do not discard negative observations on repeated labels. Keep each
 // independently and let reconciliation identify conflicting values.
 for(const value of v.get('access')??[]){
  const state=accessStates.get(clean(value));
  if(state)out.push({field:'placeAccess',value:state});
  if(daylightAccessValues.has(clean(value)))out.push({field:'placeAccess',value:'public_access_reported'},{field:'daylightAccess',value:true});
 }
 for(const value of v.get('closure')??[]){
  const closure=range(value);
  if(closure)out.push({field:'reportedClosureRange',value:closure});
 }
 // Ambiguous entrance names cannot bind coordinates to a specific gate.
 if(card.kind==='place')out.push(...entranceObservations(card,v));
 return out;
}
export function reportedAccessBlocks(fields,date){
 return fields.some(f=>f.field==='reportedClosureRange'&&date>=f.value.from&&date<=f.value.to);
}
