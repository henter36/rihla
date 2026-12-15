// Private scratch database for synthetic restart tests only. No native trip writes.
import {DatabaseSync} from 'node:sqlite';

export function diskLab(path){
 const file=new DatabaseSync(path);
 file.exec(`PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS synthetic_checkpoint(
  slot INTEGER PRIMARY KEY CHECK(slot=1), revision INTEGER NOT NULL, changeset BLOB NOT NULL
 )`);
 const load=file.prepare('SELECT revision,changeset FROM synthetic_checkpoint WHERE slot=1');
 const first=file.prepare('INSERT OR IGNORE INTO synthetic_checkpoint VALUES(1,1,?)');
 const update=file.prepare('UPDATE synthetic_checkpoint SET revision=revision+1, changeset=? WHERE slot=1 AND revision=?');
 let revision=0;
 let session;
 let failed=false;
 function restore(db){
  session=db.createSession();
  const row=load.get();
  if(!row)return;
  if(!db.applyChangeset(row.changeset))throw new Error('Invalid synthetic checkpoint');
  revision=row.revision;
 }
 function retain(){
  failed=true;
  const data=session.changeset();
  const result=revision===0?first.run(data):update.run(data,revision);
  if(result.changes!==1)throw new Error('Stale synthetic checkpoint');
  revision++;
  failed=false;
 }
 return {restore,retain,failed:()=>failed};
}
