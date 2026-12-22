// Internal adapter for HTML already received by a trusted source reader.
// Never fetch, trust model quotes, or import raw HTML into the shared index.
import {createHash} from 'node:crypto';
import {normalizePublicObservation} from './public-index.mjs';

// A semantic Schema.org identifier, not a URL to fetch.
const schemaContext=value=>typeof value==='string'&&/^https?:\/\/schema\.org\/?$/.test(value);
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
function attributeValue(rest){
 const quote=rest[0];
 if(quote==='"'||quote==="'"){
  const end=rest.indexOf(quote,1);
  return end===-1?null:{value:rest.slice(1,end),rest:rest.slice(end+1)};
 }
 const token=/^[^\s"'=<>]+/.exec(rest);
 return token?{value:token[0],rest:rest.slice(token[0].length)}:null;
}
function readAttribute(rest){
 const name=/^[\w:-]+/.exec(rest);
 if(!name)return null;
 const tail=rest.slice(name[0].length),next=tail.trimStart();
 if(!next.startsWith('='))return {name:name[0],value:'',rest:tail};
 const parsed=attributeValue(next.slice(1).trimStart());
 if(!parsed||parsed.rest&&!/^\s/.test(parsed.rest))return null;
 return {name:name[0],...parsed};
}
function scriptType(attrs){
 // Read complete attributes, not e.g. data-type or text inside another value.
 let type=null,rest=attrs.trimStart();
 while(rest){
  const item=readAttribute(rest);
  if(!item)return null;
  rest=item.rest.trimStart();
  if(item.name.toLowerCase()==='type'){
   if(type!==null)return null;
   type=item.value;
  }
 }
 return type;
}
function tagEnd(html,start){
 let quote=null;
 for(let i=start;i<html.length;i++){
  const char=html[i];
  if(quote){
   if(char===quote){quote=null;}
   continue;
  }
  if(char==='"'||char==="'"){
   quote=char;
   continue;
  }
  if(char==='>')return i;
  if(char==='<')return -1;
 }
 return -1;
}
const exampleContainers=new Set(['template','pre','code']);
const rawContainers=new Set(['script','style','title','textarea','xmp','iframe','noembed','noframes']);
function skipExampleTag(tag,closing,stack){
 if(closing){
  if(stack.at(-1)===tag)stack.pop();
  return true;
 }
 if(!exampleContainers.has(tag))return false;
 stack.push(tag);
 return true;
}
function nextMarkupTag(html,opening){
 let match;
 while((match=opening.exec(html))){
  if(match[0]==='<!--'){
   const end=html.indexOf('-->',opening.lastIndex);
   if(end===-1)return null;
   opening.lastIndex=end+3;continue;
  }
  const endOfTag=tagEnd(html,opening.lastIndex);
  if(endOfTag===-1)return null;
  const attrs=html.slice(opening.lastIndex,endOfTag);
  opening.lastIndex=endOfTag+1;
  return {tag:match[2].toLowerCase(),isClosing:match[1]==='/',attrs};
 }
 return null;
}
function sourceScripts(html){
 const scripts=[],examples=[];
 // Skip comments, quoted attributes and raw/example containers. The latter
 // may nest; skipping only the first closing tag leaks an outer example.
 const opening=/<!--|<(\/?)([a-z][\w:-]*)(?=[\s/>])/gi;
 let token;
 while((token=nextMarkupTag(html,opening))){
  const {tag,isClosing,attrs}=token;
  if(skipExampleTag(tag,isClosing,examples))continue;
  // In HTML plaintext consumes the rest of the document, including </plaintext>.
  if(tag==='plaintext')break;
  if(!rawContainers.has(tag))continue;
  const closing=new RegExp(String.raw`</${tag}\s*>`,'gi');
  closing.lastIndex=opening.lastIndex;
  const end=closing.exec(html);
  if(!end)break;
  const content=html.slice(opening.lastIndex,end.index);
  opening.lastIndex=closing.lastIndex;
  if(!examples.length&&tag==='script'&&scriptType(attrs)?.toLowerCase()==='application/ld+json')scripts.push(content);
 }
 return scripts;
}
function roots(html){
 return sourceScripts(html).flatMap(content=>{
  try{
   const raw=JSON.parse(content);
   return (Array.isArray(raw)?raw:[raw]).filter(root=>obj(root)&&schemaContext(root['@context']));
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
// Only explicit publisher literals may supply translated names. Do not
// resolve linked nodes or infer translations from model text.
function nameLiteral(value){
 if(typeof value==='string'){
  const text=label(value,240);
  return text?{language:'',text}:null;
 }
 if(!obj(value)||Object.keys(value).length!==2)return null;
 const text=label(value['@value'],240),tag=value['@language'];
 if(!text||typeof tag!=='string')return null;
 try{
  const [language]=Intl.getCanonicalLocales(tag);
  return language?{language,text}:null;
 }catch{return null}
}
const valuesOf=value=>Array.isArray(value)?value:[value];
function nameOrder(language){
 if(!language)return '0';
 return (language==='ar'||language.startsWith('ar-')?'1':'2')+language;
}
function additionalNames(raw){
 const literals=valuesOf(raw).map(value=>nameLiteral(value)).filter(Boolean);
 // Preserve the publisher's original order for ordinary strings.
 if(literals.some(item=>item.language)){
  literals.sort((a,b)=>nameOrder(a.language).localeCompare(nameOrder(b.language),'en')||a.text.localeCompare(b.text,'en'));
 }
 return literals.map(item=>item.text);
}
function publishedNames(entity){
 const byLanguage=new Map();
 for(const raw of valuesOf(entity.name)){
  const literal=nameLiteral(raw);
  if(!literal)return null;
  const {language,text}=literal;
  if(byLanguage.has(language)&&byLanguage.get(language)!==text)return null;
  byLanguage.set(language,text);
 }
 if(!byLanguage.size)return null;
 const ordered=[...byLanguage.keys()].sort((a,b)=>nameOrder(a).localeCompare(nameOrder(b),'en'));
 const [name,...translations]=ordered.map(key=>byLanguage.get(key));
 const aliases=new Set([...translations,...additionalNames(entity.alternateName)]);
 aliases.delete(name);
 return {name,aliases:[...aliases].slice(0,12)};
}
function fields(entity,page){
 const id=localId(entity['@id'],page.url);
 if(!id||entity.url!==undefined&&entity.url!==page.url)return null;
 const address=entity.address;
 if(!obj(address)||!typed(address).includes('PostalAddress'))return null;
 const names=publishedNames(entity),city=label(address.addressLocality,120);
 const country=label(typeof address.addressCountry==='string'?address.addressCountry:address.addressCountry?.name,120);
 if(!names||!city||!country)return null;
 return {sourceKey:'jsonld-'+createHash('sha256').update(id).digest('hex'),sourceUrl:page.url,...names,city,country,address:label(address.streetAddress,500),checkedAt:page.retrievedAt};
}
function candidate(page){
 const rows=roots(page.html).flatMap(root=>entities(root,page.url)).map(entity=>fields(entity,page));
 if(rows.includes(null))return null;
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
