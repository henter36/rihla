import test from 'node:test';
import assert from 'node:assert/strict';
import {cardLines} from '../mobile/ui/card-lines.cjs';

test('card lines keep duplicate text and stable identities across unrelated insertions and moves',()=>{
 const lines=Object.freeze(['مدة تقديرية','قطار','مدة تقديرية','قطار1']);
 const rows=cardLines(lines);
 assert.deepEqual(rows.map(row=>row.text),lines);
 assert.equal(new Set(rows.map(row=>row.key)).size,lines.length);
 assert.deepEqual(cardLines(['قطار1','وصول',lines[0],lines[2],lines[1]]).slice(2),[rows[0],rows[2],rows[1]]);
 assert.deepEqual(cardLines([]),[]);
});
