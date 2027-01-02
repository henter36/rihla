import test from 'node:test';
import assert from 'node:assert/strict';
import mail from '../mobile/ui/mail-model.cjs';

const extracted = {kind:'flight', city:'مدريد', to:'MAD', startDate:'2027-01-15',
  startTime:0, endDate:null, title:'PRIVATE', unverifiedFields:['endDate']};
const arrival = {id:'arrival', status:'pending_link', kind:'flight', extracted,
  summary:'PRIVATE', sourceRef:'PRIVATE', reportedState:'reported_confirmed', tripSuggestion:null};
const cards = (...items) => mail.tripArrivalsView({items});

test('arrival-only message shows local midnight but cannot start planning or disclose the message', () => {
  const [card] = cards(arrival);
  assert.equal(card.title, 'وصول إلى مدريد · MAD');
  assert.equal(card.text, '15 يناير 2027 · 00:00 بالتوقيت المحلي');
  assert.match(card.review, /تاريخ العودة غير محدد/);
  assert.doesNotMatch(JSON.stringify(card), /PRIVATE/);
  assert.equal(card.cta, null);
  assert.equal(mail.bookingForm(arrival), null);
  assert.deepEqual(mail.arrivalsView({items:[arrival]}), []);
});

test('missing and invalid times remain unknown, never midnight', () => {
  for (const startTime of [null, undefined, -1, 1440]) {
    const [card] = cards({...arrival, extracted:{...extracted, startTime}});
    assert.match(card.text, /وقت الوصول غير محدد/);
  }
});

test('do not repurpose cancelled, duplicate, linked or complete messages as partial arrivals', () => {
  for (const patch of [{reportedState:'reported_cancelled'}, {duplicateOf:{}}, {status:'linked'},
    {association:{state:'auto_linked_needs_review'}}, {association:{issues:['reported_cancelled']}}, {status:'dismissed'}, {extracted:null}, {kind:'lodging'},
    {extracted:{...extracted, endDate:'2027-01-20'}}, {extracted:{...extracted, startDate:null}}]) {
    assert.deepEqual(cards({...arrival,...patch}), []);
  }
});

test('eligible cards retain priority even when an arrival was received first', () => {
  const hotel = {id:'hotel', status:'pending_link', kind:'lodging', tripSuggestion:{}, summary:'فندق'};
  const result = cards(arrival, hotel);
  assert.equal(result.length, 2);
  assert.deepEqual(result[0], mail.arrivalsView({items:[hotel]})[0]);
  assert.equal(result[1].cta, null);
});
