// Offline rehearsal only. Store a bookmark to the immutable synthetic archive,
// never accept a plan, revision history or identity from the browser.
import {adjustments,applyAdjustment} from './answer-replay-edit.mjs';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {recoverTravelerAnswer} from '../../server/reference-traveler-answer-archive.mjs';

export function answerReplay(directory,receipt,snapshot){
 const requestId=receipt.receiptId;
 const db=new DatabaseSync(join(directory,'replay.sqlite'));
 db.exec('CREATE TABLE IF NOT EXISTS saved(receipt TEXT PRIMARY KEY, hash TEXT NOT NULL, trip TEXT UNIQUE NOT NULL, edits TEXT NOT NULL)');
 const lookup=()=>db.prepare('SELECT * FROM saved WHERE receipt=?').get(requestId);
 const recover=()=>recoverTravelerAnswer(directory,receipt,snapshot);
 let seen;
 function draft(){
  const {view,review,status,archive}=recover();
  seen=archive?.bodySha256;
  return {status,requestId,revision:1,view,review};
 }
 function model(id){
  const row=lookup(),result=recover();
  if(!row||row.trip!==id||result.status!=='projected'||row.hash!==result.archive.bodySha256)throw new Error('Unknown trip');
  const edits=JSON.parse(row.edits);
  const current=edits.reduce((prev,edit)=>applyAdjustment(prev,snapshot.context,edit),result);
  return {status:result.status,id,requestId,revision:2+edits.length,view:current.view,review:current.review,
   choices:adjustments(current,snapshot.context)};
 }
 function edit(id,stage,body){
  const row=lookup();
  const before=model(id);
  if(stage!=='approve'||body.baseRevision!==before.revision||
   !before.choices.some(c=>c.id===body.activityId&&c.delta===body.delta))throw new Error('Invalid edit');
  const edits=[...JSON.parse(row.edits),{activityId:body.activityId,delta:body.delta}];
  const saved=db.prepare('UPDATE saved SET edits=? WHERE trip=? AND edits=?').run(JSON.stringify(edits),id,row.edits);
  if(saved.changes!==1)throw new Error('Stale edit');
  return {revision:before.revision+1,bookingExecuted:false};
 }
 function list(){
  const row=lookup();
  if(!row)return {trips:[]};
  const {view:v,revision}=model(row.trip);
  const progress={done:null,total:null};
  return {trips:[{id:row.trip,requestId,revision,kind:'private_reference_trip',phase:'before',
   destination:v.stops.map(s=>s.city).join(' — ')||v.days[0].city||'رحلتي',
   startDate:v.period?.startDate??null,endDate:v.period?.endDate??null,zone:v.days[0].zone,
   travelers:null,travelerParty:null,actionCount:0,image:null,stages:{plan:progress,book:progress,link:progress,manage:progress}}]};
 }
 function save(body){
  const result=recover();
  if(!isDeepStrictEqual(body,{saveMode:'draft',baseRevision:1,acceptTentativeActivities:true})||
   result.status!=='projected'||result.archive.bodySha256!==seen||result.review.conflicts.length||
   !result.view.days.some(d=>d.schedule.length))throw new Error('Cannot save');
  db.prepare('INSERT INTO saved VALUES(?,?,?,?) ON CONFLICT(receipt) DO NOTHING').run(requestId,seen,randomUUID(),'[]');
  const {id,revision}=model(lookup().trip);
  return {status:'saved',trip:{id,revision},bookingExecuted:false};
 }
 return {requestId,draft,save,list,model,edit,close:()=>db.close()};
}
