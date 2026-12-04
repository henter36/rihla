import test from 'node:test';
import assert from 'node:assert/strict';
import {formFields,variants,formPayload,rejectionOptions} from '../admin/library-forms.mjs';
const id='venue:'+'a'.repeat(64),dossierRef='dossier-11111111-1111-4111-8111-111111111111';
const common={policyId:'fixture',sourceKey:'museum',destination:'City',name:'Museum',sourceUrl:'https://example.org/culture/museum',checkedAt:'2027-01-03T12:00'};
test('place and session forms construct exactly one observation with explicit UTC timestamps',()=>{
 const p=formPayload('drafts','venue',{...common,city:'City',country:'ES',aliases:'Museum\nMuseu\nMuseum',private:'ignored'});
 assert.deepEqual(p,{version:1,venues:[{...common,checkedAt:'2027-01-03T12:00:00Z',city:'City',country:'ES',aliases:['Museum','Museu']}],sessions:[]});
 const s=formPayload('drafts','session',{...common,venueId:id,date:'2027-01-04',zone:'Europe/Madrid',start:'10:00',end:'11:00'});
 assert.equal(s.venues.length,0);assert.equal(s.sessions[0].venueId,id);assert.equal(s.sessions[0].start,'10:00');
 assert.throws(()=>formPayload('drafts','session',{...common,venueId:id,date:'2027-01-04',zone:'Europe/Madrid',start:'11:00',end:'10:00'}));
 assert.throws(()=>formPayload('drafts','venue',{...common,city:'City',country:'ES',aliases:'',checkedAt:'2027-02-30T12:00'}));
});
test('evidence and badge forms constrain scopes, kinds and review basis',()=>{
 const input={itemId:id,scope:['identity'],occurredAt:'2027-01-03T10:00',basis:'official_source_checked',dossierRef};
 assert.deepEqual(formPayload('evidence','verified',input),{...input,occurredAt:'2027-01-03T10:00:00Z',kind:'verified'});
 assert.throws(()=>formPayload('evidence','team_visited',input));
 assert.throws(()=>formPayload('evidence','verified',{...input,scope:[]}));
 assert.throws(()=>formPayload('evidence','verified',{...input,dossierRef:'https://private.example.org'}));
 assert.deepEqual(formPayload('badges','team_visited',{itemId:id,evidenceRef:'e1',reason:'documented_team_visit'}),{itemId:id,evidenceRef:'e1',reason:'documented_team_visit',kind:'team_visited'});
 assert.throws(()=>formPayload('badges','team_visited',{itemId:id,evidenceRef:'e1',reason:'source_checked'}));
});
test('image rights, identity and exclusion forms constrain inputs and avoid extra fields',()=>{
 const input={itemId:id,grantId:'fixture-image',url:'https://photos.example.org/public/x.jpg',sourceUrl:'https://photos.example.org/public/x',attribution:'Photographer',dossierRef,quality:'5',expiresAt:'2027-01-10T00:00'};
 const p=formPayload('images',undefined,{...input,userId:'private'});assert.equal(p.quality,5);assert.equal(p.expiresAt,'2027-01-10T00:00:00Z');assert.ok(!Object.hasOwn(p,'userId'));
 assert.throws(()=>formPayload('images',undefined,{...input,url:input.url+'?token=private'}));
 assert.throws(()=>formPayload('images',undefined,{...input,quality:'6'}));
 assert.deepEqual(formPayload('identities',undefined,{leftId:id,rightId:'venue:'+'b'.repeat(64),basis:'verified_branch_identity'}),{leftId:id,rightId:'venue:'+'b'.repeat(64),basis:'verified_branch_identity'});
 assert.deepEqual(formPayload('exclusions',undefined,{itemId:id,reason:'safety_review',until:'2027-01-05T00:00'}),{itemId:id,reason:'safety_review',until:'2027-01-05T00:00:00Z'});
 assert.throws(()=>formPayload('exclusions',undefined,{itemId:id,reason:'invented',until:'2027-01-05T00:00'}));
 assert.equal(rejectionOptions.length,4);assert.equal(variants('drafts').length,2);assert.ok(formFields('evidence','verified').some(f=>f.type==='checkboxes'));
});
