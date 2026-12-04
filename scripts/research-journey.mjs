import {configuredIndexLookup} from '../server/public-index.mjs';
import {validateSourceRegistry} from '../server/research-source-coverage.mjs';
import { mkdirSync,readFileSync,writeFileSync,renameSync,openSync,closeSync,unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { newJourneyState,runJourney,journeySummary } from '../server/research-journey.mjs';
import { researchActivities,planningInput } from '../server/research-plan.mjs';
import { enrichResearch } from '../server/research-enrich.mjs';
import { inspectSources } from '../server/research-source-inspection.mjs';
import { reconcileEvidence,unifiedResearch } from '../server/research-unified.mjs';
import { discover } from '../server/providers.mjs';
import { research,assert } from '../server/validate.mjs';
const [flag,id,...args]=process.argv.slice(2);
const dir='.rihla-research/journeys';
const usage='Usage: npm run research:journey -- --new-live ID DESTINATION START END ZONE BASE MODE HOST1,HOST2 PREFERENCES | --resume-live ID | --show ID';
const validate=b=>{const x=research(b),p=planningInput(b.planning);assert(p&&(Date.parse(x.endDate)-Date.parse(x.startDate))/86400000<45,'Invalid planning window');return {...x,planning:p}};
const services={validate,discover,extract:researchActivities,enrich:enrichResearch,inspect:inspectSources,reconcile:reconcileEvidence,supplement:unifiedResearch,lookupIndex:configuredIndexLookup()};
if(!['--new-live','--resume-live','--show'].includes(flag)||!/^[a-zA-Z0-9_-]{1,64}$/.test(id??'')||(flag!=='--new-live'&&args.length)){
 console.error(usage);process.exitCode=2;
}else{
 const path=dir+'/'+id+'.json',lock=dir+'/'+id+'.lock';
 let fd,state;
 try{
  if(flag==='--show'){state=JSON.parse(readFileSync(path,'utf8'));console.log(JSON.stringify(journeySummary(state),null,2));}
  else{
   mkdirSync(dir,{recursive:true,mode:0o700});
   fd=openSync(lock,'wx',0o600);
   if(flag==='--new-live'){
    const [destination,startDate,endDate,zone,basePlace,mode,hostList,...prefs]=args;
    if(!destination||!startDate||!endDate||!zone||!basePlace||!mode||!hostList)throw Object.assign(Error(usage),{code:'BAD_INPUT'});
    let options=[...prefs],sourceRegistry,profile;
    while(['--activity-profile','--source-registry'].includes(options[0])){
     const flag=options.shift(),file=options.shift();if(!file||flag==='--activity-profile'&&profile!==undefined||flag==='--source-registry'&&sourceRegistry!==undefined)throw Object.assign(Error('Invalid option'),{code:'BAD_INPUT'});
     const value=JSON.parse(readFileSync(file,'utf8'));if(flag==='--activity-profile')profile=value;else sourceRegistry=validateSourceRegistry(value,destination);
    }
    const preferenceText=options;
    const input=validate({destination,startDate,endDate,...(profile!==undefined?{activityPreferences:profile}:{}),preferences:preferenceText.join(' ')||'تجارب محلية متنوعة',planning:{basePlace,zone,mode,start:540,end:1200}});
    state=newJourneyState(input,hostList.split(','));if(sourceRegistry)state.sourceRegistry=sourceRegistry;
    // Exclusive create: do not overwrite an existing journey.
    writeFileSync(path,JSON.stringify(state),{flag:'wx',mode:0o600});
   }else state=JSON.parse(readFileSync(path,'utf8'));
   const save=s=>{const tmp=dir+'/'+randomUUID()+'.tmp';writeFileSync(tmp,JSON.stringify(s,null,2),{flag:'wx',mode:0o600});renameSync(tmp,path)};
   await runJourney(state,{services,save,env:process.env,fetcher:fetch});
   console.log(JSON.stringify(journeySummary(state),null,2));
  }
 }catch(e){console.error(e.code??'JOURNEY_FAILED');if(state)console.log(JSON.stringify(journeySummary(state),null,2));process.exitCode=1}
 finally{if(fd!==undefined){closeSync(fd);unlinkSync(lock)}}
}
