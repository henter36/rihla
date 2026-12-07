// Operator configuration only: never derive file paths from traveler input.
// A missing or invalid registry must not prevent general discovery.
import {readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {sourceRegistryTemplate,validateSourceRegistry} from './research-source-coverage.mjs';
const norm=s=>typeof s==='string'?s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
export function generationSourceRegistry(destination,env=process.env,read=readFileSync){
 const file=env.RIHLA_GENERATION_SOURCE_REGISTRY_FILE;
 const empty=status=>({status,registry:sourceRegistryTemplate(destination)});
 if(!file)return empty('not_configured');
 try{
  if(!isAbsolute(file))return empty('configuration_invalid');
  const raw=JSON.parse(read(file,'utf8'));
  if(norm(raw?.destination)!==norm(destination))return empty('destination_not_configured');
  return {status:'configured',registry:validateSourceRegistry(raw,destination)};
 }catch{return empty('configuration_invalid')}
}
export function generationSourceSummary(status,coverage){
 if(!status)return null;
 if(status!=='configured')return {status,registered:null,consulted:null};
 const rows=coverage?.categories??[];
 return {status,registered:rows.reduce((n,c)=>n+c.registeredSources,0),consulted:rows.reduce((n,c)=>n+c.consultedSources,0)};
}
