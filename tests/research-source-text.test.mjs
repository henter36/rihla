import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlTextBlocks,pdfTextBlocks,findTextEvidence } from '../server/research-source-text.mjs';
import { inspectSources } from '../server/research-source-inspection.mjs';
const card={id:'activity-1',name:'Mercat de les Flors (سوق الزهور)',place:'Rambla de la Llibertat',sources:[{url:'https://agenda.example.org/event'}]};
const input={startDate:'2027-01-01',endDate:'2027-01-03',planning:{zone:'Europe/Madrid'}};
const pdf=Buffer.from('%PDF-1.4\nfixture');
test('HTML table preserves row text, excludes script and never confirms schedule',()=>{
 const e=htmlTextBlocks('<script>Mercat de les Flors 00:00</script><table><tr><td>Mercat de les Flors</td><td>Rambla de la Llibertat</td><td>09:00–14:00</td></tr></table>');
 const r=findTextEvidence(e,card);assert.equal(r.matches.length,1);assert.equal(r.matches[0].basis,'name_without_translated_gloss');assert.equal(r.matches[0].venueOnSameLine,true);assert.ok(r.matches[0].observedTimeTokens.includes('09:00'));assert.ok(!r.matches[0].context.includes('00:00'));assert.equal(r.matches[0].scheduleConfirmed,false);
});
test('compound original name cannot be reduced to another event',()=>{
 const r=findTextEvidence(htmlTextBlocks('<p>IMAGINA</p><p>Pista de gel</p>'),{name:'IMAGINA / Pista de gel (موسم)',place:'Fira'});assert.equal(r.matches.length,0);
});
test('entity and apostrophe normalization retains source excerpt',()=>{
 const r=findTextEvidence(htmlTextBlocks('<p>Mercat d&rsquo;Intercanvi de la Lleona &amp; altres</p>'),{name:"Mercat d'Intercanvi de la Lleona",place:'Square'});assert.equal(r.matches.length,1);assert.ok(r.matches[0].excerpt.includes('’'));assert.equal(r.matches[0].venueOnSameLine,false);
});
test('PDF text retains page number and never borrows context across pages',()=>{
 const runner=(cmd,args,opts)=>{assert.equal(cmd,'pdftotext');assert.ok(args.includes('-layout'));assert.equal(opts.input,pdf);return {status:0,stdout:'Unrelated 20:00\fMercat de les Flors\nRambla de la Llibertat\n09:00–14:00\f'};};
 const r=findTextEvidence(pdfTextBlocks(pdf,{runner}),card);assert.equal(r.matches[0].page,2);assert.ok(!r.matches[0].context.includes('20:00'));assert.equal(r.matches[0].scheduleConfirmed,false);
});
test('missing executable and image-only PDF are explicit',()=>{
 assert.equal(pdfTextBlocks(pdf,{runner:()=>({error:{code:'ENOENT'}})}).status,'pdf_parser_not_installed');assert.equal(pdfTextBlocks(pdf,{runner:()=>({status:0,stdout:'\f'})}).status,'pdf_no_text');assert.equal(pdfTextBlocks(Buffer.from('not a PDF')).status,'invalid_pdf');
});
test('text matches remain distinct from exact structured identity',async()=>{
 const r=await inspectSources({input,result:{cards:[card]}},{hosts:new Set(['agenda.example.org']),fetchPage:async url=>({url,html:'<p>Mercat de les Flors</p><p>Rambla de la Llibertat</p>',retrievedAt:'2026-12-04T00:00:00Z'})});assert.equal(r.summary.textEvidenceActivities,1);assert.equal(r.summary.matchedActivities,0);assert.equal(r.canApprove,false);assert.equal(r.providerRequests,0);
});
