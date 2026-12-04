import {readFileSync} from 'node:fs';
import {restoreSupplement} from '../server/research-replay.mjs';
import {reconcileEvidence} from '../server/research-unified.mjs';
import {normalizeActivityPreferences,normalizeActivityFacts} from '../server/research-activity-preferences.mjs';
const [flag,path,...rest]=process.argv.slice(2);
try{
 if(flag==='--template'&&!path&&!rest.length){
  console.log(JSON.stringify({preferences:{interests:['nature','culture','workshops','local_experiences'],deprioritize:[],excludedActivityIds:[],childAges:[],requireAgeEvidence:false,maxEffort:null,maxVisitMinutes:null,maxDailyActivities:null,maxDailyVisitMinutes:null,minGapMinutes:0,dailyAdmissionBudget:null},facts:[]},null,2));
 }else if(flag==='--preview'&&path&&!rest.length){
  const raw=JSON.parse(readFileSync(path,'utf8'));
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!['preferences','facts'].includes(k))||!normalizeActivityPreferences(raw.preferences))throw Object.assign(Error('Profile required'),{code:'INVALID_ACTIVITY_PREFERENCES'});
  normalizeActivityFacts(raw.facts??[]);
  const dir='.rihla-research';
  const base=JSON.parse(readFileSync(dir+'/enriched.json','utf8'));
  let saved=base;try{saved=restoreSupplement(base,JSON.parse(readFileSync(dir+'/unified.json','utf8')))}catch(e){if(e.code!=='ENOENT')throw e}
  const inspection=JSON.parse(readFileSync(dir+'/source-inspection.json','utf8'));
  const r=reconcileEvidence(saved,inspection,{activityPreferences:raw.preferences,activityFacts:raw.facts??[]});
  console.log(JSON.stringify({status:'activity_preference_preview',canApprove:false,providerRequests:0,sourceRequests:0,preferences:r.preview.activityPreferences,decisions:r.preview.activityPreferenceDecisions,trip:r.preview.trip,coverage:r.preview.coverageQuality,unscheduled:r.preview.unscheduled,note:'معاينة جديدة غير محفوظة. تقديرات المستخدم ليست أدلة مستقلة؛ فجوة الأنشطة ليست وقت راحة مؤكدًا؛ لا تشمل الميزانية النقل والطعام والسكن.'},null,2));
 }else throw Object.assign(Error('Usage: npm run research:profile -- --template | --preview profile.json'),{code:'BAD_INPUT'});
}catch(e){console.error(e.code??'ACTIVITY_PROFILE_FAILED');process.exitCode=1}
