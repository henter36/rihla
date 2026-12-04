import {readFileSync} from 'node:fs';
import {venueSelectionTemplate,venueSearchQuery} from '../server/activity-identity.mjs';
import {searchPlaces} from '../server/providers.mjs';
try{
 const [flag,scope,...args]=process.argv.slice(2);
 if(!['--template','--match'].includes(flag)||!/^[A-Za-z0-9_-]{1,64}$/.test(scope??'')||args.length!==(flag==='--template'?0:3))throw Error('BAD_INPUT');
 const saved=JSON.parse(readFileSync(scope==='unified'?'.rihla-research/unified.json':'.rihla-research/journeys/'+scope+'.json','utf8'));
 const template=venueSelectionTemplate(saved);
 if(flag==='--template')console.log(JSON.stringify(template,null,2));
 else{
  const entry=template.activities.find(a=>a.activityId===args[0]);
  const query=venueSearchQuery(entry,args[1],args[2]);
  const result=await searchPlaces({query});
  console.log(JSON.stringify({status:'manual_match_required',activityId:entry.activityId,query,places:result.places,selected:null,canApprove:false,note:'نتائج استعلام مقيد نصيًا بالمدينة والدولة، لا ضمان تطابق جغرافي. راجع كل فرع ومدخل؛ لا اختيار آلي.'},null,2));
 }
}catch(e){console.error(typeof e.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'VENUE_REVIEW_FAILED');process.exitCode=1}
