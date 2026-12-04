// Versioned preference profile; no inference or modification of saved trips.
import {normalizeActivityPreferences} from './research-activity-preferences.mjs';
const defaults=()=>({revision:0,pace:null,maxWalkKm:null,travelers:null,spendLevel:null,interests:[],halalOnly:null,prayerAware:null,excludedPlaceIds:[]});
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const invalid=()=>{throw fail('PREFERENCES_INPUT_INVALID',400)};
const nullableEnum=(value,values)=>value===null||values.includes(value);
const nullableBool=value=>value===null||typeof value==='boolean';
function partyValid(value) {
  if (value===null) {
    return true;
  }
  return obj(value)&&Object.keys(value).length===2&&Number.isSafeInteger(value.adults)&&value.adults>=1&&Number.isSafeInteger(value.children)&&value.children>=0&&Number.isSafeInteger(value.adults+value.children);
}
function validExcluded(values) {
  return Array.isArray(values)&&values.length<=100&&new Set(values).size===values.length&&values.every(x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x));
}
export function normalizeTravelerPreferences(raw) {
  const fields=Object.keys(defaults());
  if (!obj(raw)||Object.keys(raw).length!==fields.length||fields.some(k=>!Object.hasOwn(raw,k))) {
    invalid();
  }
  if (!Number.isSafeInteger(raw.revision)||raw.revision<0||raw.revision>=Number.MAX_SAFE_INTEGER) {
    invalid();
  }
  if (!nullableEnum(raw.pace,['relaxed','moderate','intense'])||!nullableEnum(raw.spendLevel,['budget','moderate','premium'])||!partyValid(raw.travelers)) {
    invalid();
  }
  if (raw.maxWalkKm!==null&&!(typeof raw.maxWalkKm==='number'&&Number.isFinite(raw.maxWalkKm)&&raw.maxWalkKm>=0)) {
    invalid();
  }
  if (!nullableBool(raw.halalOnly)||!nullableBool(raw.prayerAware)||!validExcluded(raw.excludedPlaceIds)) {
    invalid();
  }
  let interests;
  try {
    interests=normalizeActivityPreferences({interests:raw.interests}).interests;
  } catch {
    invalid();
  }
  return {...raw,interests,excludedPlaceIds:[...raw.excludedPlaceIds],travelers:raw.travelers===null?null:{adults:raw.travelers.adults,children:raw.travelers.children}};
}
export function preferencesAccess(db,scope,owned) {
  // Table selection is from server code only; ownerId is bound as a parameter.
  const table=owned?'owned_preferences':'traveler_preferences';
  const read=db.prepare('SELECT revision,body FROM '+table+' WHERE owner_id=?');
  const insert=db.prepare('INSERT INTO '+table+'(owner_id,revision,body) VALUES(?,?,?) ON CONFLICT(owner_id) DO NOTHING');
  const update=db.prepare('UPDATE '+table+' SET revision=?,body=? WHERE owner_id=? AND revision=?');
  return {
    getPreferences(){
      const row=read.get(scope);
      if (!row) {
        return defaults();
      }
      const profile=normalizeTravelerPreferences(JSON.parse(row.body));
      if (profile.revision!==row.revision) {
        throw fail('PREFERENCES_RECORD_MISMATCH',500);
      }
      return profile;
    },
    replacePreferences(raw){
      const profile=normalizeTravelerPreferences(raw),next={...profile,revision:profile.revision+1},body=JSON.stringify(next);
      const result=profile.revision===0?insert.run(scope,next.revision,body):update.run(next.revision,body,scope,profile.revision);
      if (result.changes!==1) {
        throw fail('PREFERENCES_REVISION_CONFLICT',409);
      }
      return next;
    }
  };
}
