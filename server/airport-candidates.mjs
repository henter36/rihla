// #383: public-domain OurAirports data is a discovery aid, not a routing
// identity. Airport reference coordinates may be far from a passenger terminal.
import {readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
const SOURCE='https://ourairports.com/data/';
const required=['ident','type','name','iata_code','iso_country','municipality','latitude_deg','longitude_deg','scheduled_service'];
const iata=x=>typeof x==='string'&&/^[A-Z]{3}$/.test(x);
const invalid=()=>new Error('AIRPORT_CANDIDATES_INVALID');
// RFC 4180 fields, including quoted commas, escaped quotes and newlines.
function* csvRecords(csv){
 const field=/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\n|\r|$)/y;
 let row=[];
 while(field.lastIndex<csv.length){
  const m=field.exec(csv);
  if(!m)throw invalid();
  row.push(m[1]===undefined?m[2]:m[1].replaceAll('""','"'));
  if(m[3]!==','){yield row;row=[]}
  else if(field.lastIndex===csv.length){row.push('');yield row;row=[]}
 }
}
function columns(header){
 if(!header||new Set(header).size!==header.length||required.some(name=>!header.includes(name)))throw invalid();
 return Object.fromEntries(required.map(name=>[name,header.indexOf(name)]));
}
function coordinate(raw,limit){
 if(!raw.trim())return null;
 const n=Number(raw);
 return Number.isFinite(n)&&Math.abs(n)<=limit?n:null;
}
function candidate(row,idx){
 const code=row[idx.iata_code];
 if(!iata(code))return null;
 const lat=coordinate(row[idx.latitude_deg],90),lon=coordinate(row[idx.longitude_deg],180);
 return Object.freeze({airport:code,ident:row[idx.ident],name:row[idx.name],country:row[idx.iso_country],city:row[idx.municipality],type:row[idx.type],scheduledService:row[idx.scheduled_service]==='yes',referencePoint:lat===null||lon===null?null:Object.freeze({latitude:lat,longitude:lon}),sourceUrl:SOURCE,reviewRequired:true});
}
export function createAirportCandidateCatalog(csv){
 if(typeof csv!=='string'||!csv.trim())throw invalid();
 const records=csvRecords(csv.replace(/^\uFEFF/,'')),header=records.next().value,idx=columns(header),map=new Map();
 for(const row of records){
  if(row.length!==header.length)throw invalid();
  const entry=candidate(row,idx);
  if(!entry)continue;
  if(!map.has(entry.airport))map.set(entry.airport,[]);
  map.get(entry.airport).push(entry);
 }
 return Object.freeze({sourceUrl:SOURCE,sourceDigest:createHash('sha256').update(csv).digest('hex'),lookup:code=>iata(code)?(map.get(code)??[]).slice():[]});
}
// Load an operator-provided snapshot once, without contacting any provider.
export function configuredAirportCandidates({env=process.env}={}){
 const path=env.RIHLA_AIRPORT_CANDIDATES_FILE;
 if(path===undefined||path==='')return undefined;
 if(typeof path!=='string'||!isAbsolute(path)||path.includes('\0'))throw invalid();
 try{return createAirportCandidateCatalog(readFileSync(path,'utf8'))}catch{throw invalid()}
}
