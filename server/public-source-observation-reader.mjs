// Internal adapter for HTML already received by a trusted source reader.
// Never fetch, trust model quotes, or import raw HTML into the shared index.
import {createHash} from 'node:crypto';
import {normalizePublicObservation} from './public-index.mjs';

const schemaContexts=new Set(['https://schema.org','https://schema.org/','http://schema.org','http://schema.org/']);
const publicTypes=new Set(['TouristAttraction','Museum','Park','Zoo','Aquarium','Hotel','LodgingBusiness','Restaurant','CafeOrCoffeeShop','LandmarksOrHistoricalBuildings','AmusementPark','ArtGallery','Library','PerformingArtsTheater','MovieTheater','ShoppingCenter','SkiResort','Campground']);
const genericTypes=new Set(['Place','LocalBusiness','Organization']);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const typed=n=>(Array.isArray(n?.['@type'])?n['@type']:[n?.['@type']]).map(x=>typeof x==='string'?x.replace(/^https?:\/\/schema\.org\//,''):'');
const label=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():null;
const maxHtmlBytes=1024*1024; // Same bounds as the existing public HTML reader.

function publicVenue(n){
 if(!obj(n)||n.publicAccess===false)return false;
 const types=typed(n);
 if(types.some(t=>!publicTypes.has(t)&&!genericTypes.has(t)))return false;
 return types.some(t=>publicTypes.has(t))||types.includes('Place')&&n.publicAccess===true;
}
function scriptType(attrs){
 // Read complete attributes, not e.g. data-type or text inside another value.
 const token=/\s+([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/gy;
 let type=null,pos=0;
 while(pos<attrs.length&&attrs.slice(pos).trim()){
  token.lastIndex=pos;
  const m=token.exec(attrs);
  if(!m)return null;
  pos=token.lastIndex;
  if(m[1].toLowerCase()==='type'){
   if(type!==null)return null;
   type=m[2]??m[3]??m[4]??'';
  }
 }
 return type;
}
function sourceScripts(html){
 const scripts=[];
 // A bounded HTML tokenizer for source scripts. Skip comments, quoted
 // attributes and raw/example containers rather than searching their text.
 const opening=/<!--|<([a-z][\w:-]*)(?=[\s/>])((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi;
 const containers=new Set(['script','style','title','textarea','template','pre','code','xmp','iframe','noembed','noframes','plaintext']);
 let match;
 while((match=opening.exec(html))){
  if(match[0]==='<!--'){
   const end=html.indexOf('-->',opening.lastIndex);
   if(end===-1)break;
   opening.lastIndex=end+3;continue;
  }
  const tag=match[1].toLowerCase();
  if(!containers.has(tag))continue;
  const closing=new RegExp('</'+tag+'\\s*>','gi');
  closing.lastIndex=opening.lastIndex;
  const end=closing.exec(html);
  if(!end)break;
  const content=html.slice(opening.lastIndex,end.index);
  opening.lastIndex=closing.lastIndex;
  if(tag==='script'&&scriptType(match[2])?.toLowerCase()==='application/ld+json')scripts.push(content);
 }
 return scripts;
}
function roots(html){
 return sourceScripts(html).flatMap(content=>{
  try{
   const raw=JSON.parse(content);
   return (Array.isArray(raw)?raw:[raw]).filter(root=>obj(root)&&schemaContexts.has(root['@context']));
  }catch{return []}
 });
}
function localId(raw,pageUrl){
 if(typeof raw!=='string'||!raw.trim())return null;
 try{
  const id=new URL(raw,pageUrl),hash=id.hash;
  if(id.username||id.password||id.port||hash&&!/^#[a-zA-Z0-9_-]{1,100}$/.test(hash))return null;
  id.hash='';
  return id.href===pageUrl?id.href+hash:null;
 }catch{return null}
}
function graphEntity(root,pageUrl){
 const graph=root['@graph'];
 if(!Array.isArray(graph))return [];
 const pages=graph.filter(n=>obj(n)&&typed(n).some(t=>t==='WebPage'||t==='ItemPage')&&(n.url===undefined||n.url===pageUrl)&&(n['@id']===undefined?n.url===pageUrl:localId(n['@id'],pageUrl)!==null));
 const candidates=[];
 for(const page of pages){
  const linked=page.mainEntity;
  if(publicVenue(linked)){candidates.push(linked);continue;}
  const id=localId(linked?.['@id'],pageUrl);
  if(id)candidates.push(...graph.filter(n=>publicVenue(n)&&localId(n['@id'],pageUrl)===id));
 }
 return candidates;
}
function entities(root,pageUrl){
 return publicVenue(root)?[root]:graphEntity(root,pageUrl);
}
function fields(entity,page){
 const id=localId(entity['@id'],page.url);
 if(!id||entity.url!==undefined&&entity.url!==page.url)return null;
 const address=entity.address;
 if(!obj(address)||!typed(address).includes('PostalAddress'))return null;
 const name=label(entity.name,240),city=label(address.addressLocality,120);
 const country=label(typeof address.addressCountry==='string'?address.addressCountry:address.addressCountry?.name,120);
 if(!name||!city||!country)return null;
 const aliases=(Array.isArray(entity.alternateName)?entity.alternateName:[entity.alternateName]).map(x=>label(x,240)).filter(Boolean);
 return {sourceKey:'jsonld-'+createHash('sha256').update(id).digest('hex'),sourceUrl:page.url,name,aliases:[...new Set(aliases)].slice(0,12),city,country,address:label(address.streetAddress,500),checkedAt:page.retrievedAt};
}
function candidate(page){
 const rows=roots(page.html).flatMap(root=>entities(root,page.url)).map(entity=>fields(entity,page));
 if(rows.some(row=>row===null))return null;
 // Reject competing primary identities or conflicting field observations.
 const unique=new Map(rows.map(row=>[JSON.stringify(row),row]));
 return unique.size===1?[...unique.values()][0]:null;
}
function eligiblePage(page){
 if(page?.format!=='html'||typeof page.html!=='string'||Buffer.byteLength(page.html)>maxHtmlBytes)return false;
 try{
  const u=new URL(page.url);
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&u.href===page.url;
 }catch{return false}
}
export function readPublicVenueObservation(page,{policy,policyId,now}={}){
 try{
  if(!eligiblePage(page))return null;
  const row=candidate(page);
  if(!row)return null;
  const {address,...identity}=row;
  // Reuse the exact storage policy/expiry check; no caller can obtain rights
  // merely because a host was fetch-approved or a page contains JSON-LD.
  const observation=normalizePublicObservation({version:1,venues:[{...identity,policyId,destination:row.city}],sessions:[]},policy,now);
  const {name,aliases,city,country,sourceKey,sourceUrl,checkedAt}=observation.body;
  return {kind:'public_venue',policyId,sourceKey,sourceUrl,name,aliases,city,country,address,checkedAt};
 }catch{return null}
}

// Policy IDs come from the trusted source adapter, never the model's claims.
// Pages are reused as supplied; no new retrieval or model request is implicit.
export function readPublicVenueObservations(context){
 try{
  const pages=context?.pages;
  if(!Array.isArray(pages))return [];
  const {policy,now}=context;
  return pages.map(entry=>{
   try{return readPublicVenueObservation(entry?.page,{policy,policyId:entry?.policyId,now})}catch{return null}
  }).filter(Boolean);
 }catch{return []}
}
