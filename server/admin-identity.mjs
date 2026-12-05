// Trusted fixture directory. Roles are server-provisioned and re-read on every request.
import {randomUUID} from 'node:crypto';
export function createFixtureIdentity(sessions){
 const directory=new Map();
 return Object.freeze({
  provision(roles){
   const id=randomUUID();sessions.provision(id);directory.set(id,{id,roles:[...roles],enabled:true});
   return {id,...sessions.issue(id)};
  },
  lookupStaff(id){const p=directory.get(id);return p?{...p,roles:[...p.roles]}:null},
  resolvePrincipal(req){
   const auth=req.headers.authorization;
   if(typeof auth!=='string'||!/^Bearer [a-f0-9]{64}$/.test(auth)||req.headersDistinct?.authorization?.length!==1)return null;
   const session=sessions.resolve(auth.slice(7)),p=directory.get(session?.id);
   return p?.enabled===true?{id:p.id,roles:[...p.roles]}:null;
  },
  disable(id){sessions.disable(id);const p=directory.get(id);if(p)p.enabled=false},
  removeRole(id){const p=directory.get(id);if(p)p.roles=[]}
 });
}
