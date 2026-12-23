// The local browser launcher supplies a short-lived server-issued credential once.
// Never read URL parameters, saved development credentials or public environment keys.
const {calibrationHealth,REQUEST,presentation}=require('./traveler-calibration.cjs');
function rejectedSample(health){
 return health.mode!=='synthetic-whole-reference-fixture'||health.fixture!==true||
    health.providerResponses!=='synthetic'||health.openaiConfigured!==false||
    health.mapsConfigured!==false||health.bookingChanges!==false||health.database!=='temporary_sqlite'||
    health.generationStrategy!=='reference_model'||health.referenceWholeJourneyVersion!==2;
}
async function openTravelerTest(host,createSource,calibration=false){
 const base='http://127.0.0.1:8788';
 if(host.location?.origin!==base||typeof host.takeTravelerSession!=='function')throw new Error('Local session required');
 const fetcher=(url,init)=>{
  if(new URL(url).origin!==base)throw new Error('Unexpected test origin');
  return host.fetch(url,{...init,redirect:'error',credentials:'omit',cache:'no-store'});
 };
 const travelerCase=calibration&&typeof host.takeTravelerCase==='function'?
  require('./traveler-case.cjs').validateBinding(await host.takeTravelerCase(),calibration):null;
 const response=await fetcher(base+'/health');
 if(!response.ok)throw new Error('Unavailable test host');
 const health=await response.json();
 if(calibration?!calibrationHealth(health,calibration,travelerCase):rejectedSample(health)){
  throw new Error('Unexpected test host');
 }
 const token=await host.takeTravelerSession();
 if(typeof token!=='string'||!/^rihla-fixture-[a-f0-9]{64}$/.test(token))throw new Error('Invalid test session');
 const source=createSource({base,token,health,fetcher,calibration,travelerCase});
 await source.get('/me/trips');
 if(!calibration)return source;
 const idPath='/itineraries/request-id';
 const identity=await source.get(idPath);
 if(identity?.requestId!==(travelerCase?.input.requestId??REQUEST))throw new Error('Unexpected calibration case');
 return {...source,travelerCase,...presentation(calibration,health.calibrationReadOnly===true,travelerCase),get:path=>path===idPath?Promise.resolve(identity):source.get(path)};
}
module.exports={openTravelerTest};
