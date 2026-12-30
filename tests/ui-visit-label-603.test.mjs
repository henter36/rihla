import test from 'node:test';
import assert from 'node:assert/strict';
import {copy,timeChangeLabel} from '../mobile/ui/answer-copy.cjs';

test('time controls use the visible activity name while preserving inline attribution',()=>{
 const original='زيارة [المعرض](https://example.test/gallery) حسب البلدية';
 assert.equal(timeChangeLabel(original,'14:15'),'غيّر وقت زيارة المعرض حسب البلدية إلى 14:15');
 assert.deepEqual(copy(original).sources,['https://example.test/gallery']);
 assert.equal(timeChangeLabel('حديقة https://example.test/park','09:00'),'غيّر وقت حديقة إلى 09:00');
 assert.equal(timeChangeLabel('https://example.test/park','09:00'),'غيّر وقت الزيارة إلى 09:00');
});
