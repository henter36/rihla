// Shared, synchronous transaction participant for owner route approvals.
// Caller MUST hold BEGIN IMMEDIATE on the owned database and authenticate owner.
// No support table means an ordinary owner-only proposal database.
export function recordSupportApproval(db,{ownerId,tripId,proposalId,baseRevision,appliedRevision,at}){
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='support_repairs'").get())return;
 if(typeof proposalId!=='string'||!proposalId)throw Object.assign(Error('ROUTE_PROPOSAL_REQUIRED'),{code:'ROUTE_PROPOSAL_REQUIRED'});
 const row=db.prepare(`SELECT x.id,x.case_id,x.status,x.base_revision
 FROM support_repairs x JOIN support_cases c ON c.id=x.case_id
 WHERE c.owner_id=? AND c.trip_id=? AND x.owner_proposal_id=?`).get(ownerId,tripId,proposalId);
 if(!row)return;
 if(row.status!=='handed_off'||row.base_revision!==baseRevision||appliedRevision!==baseRevision+1||
 !Number.isSafeInteger(at)||at<0||
 db.prepare('SELECT 1 FROM support_repair_results WHERE repair_id=?').get(row.id))
 throw Object.assign(Error('ROUTE_SUPPORT_REPAIR_STALE'),{code:'ROUTE_SUPPORT_REPAIR_STALE'});
 db.prepare('INSERT INTO support_repair_results VALUES(?,?,?,?)').run(row.id,appliedRevision,at,ownerId);
 db.prepare('INSERT INTO support_audit(case_id,actor_id,action,at) VALUES(?,?,?,?)').run(row.case_id,ownerId,'repair_applied',at);
}
