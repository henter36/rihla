import test from 'node:test';
import assert from 'node:assert/strict';
import {bookingRecipientFingerprint} from '../server/booking-recipient-binding.mjs';
import {createSesBookingSender} from '../server/booking-ses-sender.mjs';
const now=Date.parse('2027-01-01'),terms={recipientId:'venue-1',serviceType:'restaurant',serviceId:'dinner',date:'2027-01-15',zone:'Europe/Madrid',minute:1140,windowStart:1080,windowEnd:1200,party:3,maxPrice:{minor:0,currency:'EUR'}};
const request={id:'req-1',status:'dispatching',attemptId:'attempt-1',terms,authorization:{terms:structuredClone(terms),expiresAt:now+60000}};
const recipient={id:'venue-1',serviceId:'dinner',serviceName:'Dinner reservation',email:'restaurant@example.invalid'};
function setup(t,send=async()=>({MessageId:'synthetic-message'})){
 const calls=[],claims=[],outcomes=[];
 class Client{
  constructor(config){assert.equal(config.maxAttempts,1)}
  async send(command,options){calls.push(command.input);assert.ok(options.abortSignal);return send()}
  destroy(){}
 }
 class Command{constructor(input){this.input=input}}
 const sender=createSesBookingSender({SESv2Client:Client,SendEmailCommand:Command,region:'eu-west-1',fromAddress:'requests@example.invalid',replyDomain:'reply.example.invalid',replyKey:Buffer.alloc(32,7),enabled:true});
 t.after(()=>sender.close());
 const journal={claim(c){claims.push(c);return claims.length===1},finish(c){outcomes.push(c)}};
 return {sender,journal,calls,claims,outcomes};
}
const input=(f,overrides={})=>({ownerId:'owner_A',request,recipient,journal:f.journal,now,...overrides});
test('SES payload uses configured sender, single trusted recipient and unique private reply address',async t=>{
 const f=setup(t),result=await f.sender.send(input(f));
 assert.equal(result.outcome,'sent');assert.equal(result.messageId,'synthetic-message');
 assert.equal(f.calls.length,1);assert.equal(f.claims.length,1);assert.equal(f.outcomes[0].outcome,'sent');
 const message=f.calls[0];
 assert.equal(message.FromEmailAddress,'RIHLA <requests@example.invalid>');
 assert.deepEqual(message.Destination.ToAddresses,[recipient.email]);
 assert.match(result.replyAddress,/^booking-[a-f0-9]{48}@reply\.example\.invalid$/);
 assert.deepEqual(message.ReplyToAddresses,[result.replyAddress]);
 assert.match(message.Content.Simple.Body.Text.Data,/Guests: 3/);
 assert.ok(!JSON.stringify(message).includes('owner_A'));
 assert.notEqual(f.sender.prepare(input(f,{ownerId:'owner_B'})).replyAddress,result.replyAddress);
 assert.notEqual(f.sender.prepare(input(f,{request:{...request,id:'req-2'}})).replyAddress,result.replyAddress);
 assert.equal((await f.sender.send(input(f))).reason,'prior_dispatch_claim');
 assert.equal(f.calls.length,1);
});
test('expired, altered or unapproved requests and unmatched recipients never claim or send',async t=>{
 const f=setup(t);
 for(const change of [{now:now+60000},{request:{...request,status:'draft'}},{request:{...request,terms:{...terms,party:4}}},{recipient:{...recipient,email:'a@example.invalid\r\nBcc: b@example.invalid'}},{recipient:{...recipient,id:'other'}}]){
  await assert.rejects(f.sender.send(input(f,change)));
 }
 assert.equal(f.calls.length,0);assert.equal(f.claims.length,0);
});
test('unknown provider result or failure is recorded once, no retry',async t=>{
 const f=setup(t,async()=>{throw Error('network')});
 const result=await f.sender.send(input(f));
 assert.equal(result.outcome,'unknown');assert.equal(result.messageId,null);
 assert.equal(f.outcomes[0].outcome,'unknown');assert.equal(f.calls.length,1);
 await f.sender.send(input(f));assert.equal(f.calls.length,1);
});
test('disabled or missing journal never invokes provider',async t=>{
 assert.throws(()=>createSesBookingSender(),{code:'BOOKING_SES_NOT_CONFIGURED'});
 const f=setup(t);
 await assert.rejects(f.sender.send(input(f,{journal:null})),{code:'BOOKING_DISPATCH_JOURNAL_REQUIRED'});
 assert.equal(f.calls.length,0);
});

test('trusted directory language localizes the request and preserves exact terms',t=>{
 const f=setup(t);
 for(const [language,expected] of [['ar-SA','طلب حجز'],['es-ES','Solicitud de reserva'],['ca','Sol·licitud de reserva'],['fr-FR','Demande de réservation'],['xx','Reservation request'],['constructor','Reservation request']]){
  const message=f.sender.prepare(input(f,{recipient:{...recipient,language}})).message;
  assert.ok(message.Content.Simple.Subject.Data.includes(expected));
  const body=message.Content.Simple.Body.Text.Data;
  assert.ok(body.includes('2027-01-15'));assert.ok(body.includes('19:00 (Europe/Madrid)'));assert.match(body,/: 3/);
  assert.equal(message.Destination.ToAddresses[0],recipient.email);
 }
 assert.equal(f.calls.length,0);
});

test('activity-bound authorization cannot dispatch with a changed or absent recipient snapshot',async t=>{
 const f=setup(t),fingerprint=bookingRecipientFingerprint(recipient);
 const bound={...request,activityId:'visit',recipientFingerprint:fingerprint,authorization:{...request.authorization,recipientFingerprint:fingerprint}};
 for(const change of [{request:bound,recipient:{...recipient,email:'changed@example.invalid'}},{request:bound,recipient:{...recipient,language:'es'}},{request:{...bound,authorization:request.authorization}},{request:{...request,activityId:'visit'}}]){
  await assert.rejects(f.sender.send(input(f,change)),{code:'BOOKING_RECIPIENT_CHANGED'});
 }
 assert.equal(f.calls.length,0);assert.equal(f.claims.length,0);
 assert.equal((await f.sender.send(input(f,{request:bound}))).outcome,'sent');
});
