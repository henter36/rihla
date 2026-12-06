// Narrow observations from an exact activity/venue section. A label is
// evidence to review, not proof of unrestricted or safe public access.
import {coordinates} from './routing-point.mjs';
const clean=s=>typeof s==='string'?s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
const iso=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const keys=new Map([
 ['location','venue'],['lloc','venue'],['lugar','venue'],['الموقع','venue'],
 ['access','access'],['accés','access'],['acceso','access'],['الدخول','access'],
 ['access point','entrance'],['entrance','entrance'],['punt d’accés','entrance'],["punt d'accés",'entrance'],['entrada','entrance'],['نقطة الدخول','entrance'],
 ['entrance coordinates','point'],['access point coordinates','point'],['coordenades de l’entrada','point'],["coordenades de l'entrada",'point'],['coordenadas de entrada','point'],['إحداثيات المدخل','point'],
 ['closure dates','closure'],['dates de tancament','closure'],['fechas de cierre','closure'],['تواريخ الإغلاق','closure']
]);
const accessStates=new Map([
 ['public access','public_access_reported'],['accés públic','public_access_reported'],['acceso público','public_access_reported'],['دخول عام','public_access_reported'],
 ['private access','restricted_access_reported'],['accés privat','restricted_access_reported'],['acceso privado','restricted_access_reported'],['دخول خاص','restricted_access_reported'],
 ['permit required','restricted_access_reported'],['permís obligatori','restricted_access_reported'],['permiso obligatorio','restricted_access_reported'],['يتطلب تصريحًا','restricted_access_reported']
]);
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
  if(values.has(k)&&values.get(k)!==v)return new Map();
  values.set(k,v);
 }
 return values;
}
export function placeAccessObservations(card,lines,h){
 if(card.kind!=='place'||h<0)return [];
 const v=section(lines,h);
 if(!clean(card.place)||clean(v.get('venue'))!==clean(card.place))return [];
 const out=[],state=accessStates.get(clean(v.get('access'))),entrance=v.get('entrance'),closure=range(v.get('closure')??'');
 if(state)out.push({field:'placeAccess',value:state});
 // A named access point is not a navigable coordinate or proof of permission.
 if(entrance&&clean(entrance)!==clean(card.place)&&!/^https?:/i.test(entrance)){
  out.push({field:'reportedAccessPoint',value:entrance});
  const point=publishedPoint(v.get('point'));
  if(point)out.push({field:'reportedAccessCoordinates',value:{name:entrance,...point}});
 }
 if(closure)out.push({field:'reportedClosureRange',value:closure});
 return out;
}
export function reportedAccessBlocks(fields,date){
 return fields.some(f=>f.field==='reportedClosureRange'&&date>=f.value.from&&date<=f.value.to);
}
