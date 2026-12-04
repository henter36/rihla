import { spawnSync } from 'node:child_process';
const MAX_TEXT=512*1024;
const tidy=s=>s.replace(/\s+/g,' ').trim();
const norm=s=>tidy(s.normalize('NFKC').replace(/[’‘ʼ]/g,"'")).toLowerCase();
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',rsquo:'’',lsquo:'‘',ndash:'–',mdash:'—',eacute:'é',agrave:'à',ccedil:'ç',iacute:'í',oacute:'ó',uacute:'ú',egrave:'è',ograve:'ò',middot:'·'};
function decode(s){return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(m,k)=>{
 if(k[0]==='#'){const n=k[1].toLowerCase()==='x'?parseInt(k.slice(2),16):Number(k.slice(1));return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):m;}
 return Object.hasOwn(entities,k)?entities[k]:m;
});}
export function htmlTextBlocks(html){
 // Limited non-executing text recovery, not a browser visibility check.
 const text=html.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style|template|noscript|head|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ').replace(/<\/?(?:td|th)\b[^>]*>/gi,' | ').replace(/<\/?(?:tr|table|p|div|section|article|h[1-6]|li|ul|ol|br|hr|dt|dd|main|aside|header|footer|nav)\b[^>]*>/gi,'\n').replace(/<[^>]*>/g,' ');
 const decoded=decode(text);
 return {status:'text_extracted',format:'html',blocks:decoded.slice(0,MAX_TEXT).split(/\r?\n/).map(tidy).filter(Boolean).map((text,i)=>({text,block:i+1})),truncated:decoded.length>MAX_TEXT};
}
export function pdfTextBlocks(bytes,{timeoutMs=6000,runner=spawnSync}={}){
 if(!Buffer.isBuffer(bytes)||!bytes.subarray(0,1024).includes(Buffer.from('%PDF-')))return {status:'invalid_pdf',format:'pdf',blocks:[]};
 // Local development only; production needs an isolated, patched parser.
 const result=runner('pdftotext',['-f','1','-l','80','-layout','-enc','UTF-8','-','-'],{input:bytes,encoding:'utf8',timeout:Math.max(1,Math.min(6000,timeoutMs)),maxBuffer:MAX_TEXT,killSignal:'SIGKILL',windowsHide:true,env:{PATH:process.env.PATH??'/usr/bin:/bin',LANG:'C.UTF-8'}});
 if(result.error||result.status!==0)return {status:result.error?.code==='ENOENT'?'pdf_parser_not_installed':result.error?.code==='ETIMEDOUT'?'pdf_parser_timeout':'pdf_text_unavailable',format:'pdf',blocks:[]};
 const blocks=[];
 for(const [i,p] of String(result.stdout??'').split('\f').entries())for(const [j,line] of p.split(/\r?\n/).entries()){
  const text=tidy(line);if(text)blocks.push({page:i+1,block:j+1,text});
 }
 return {status:blocks.length?'text_extracted':'pdf_no_text',format:'pdf',blocks,pageLimit:80};
}
const escapeRE=s=>s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
const has=(text,term)=>new RegExp('(?:^|[^\\p{L}\\p{N}])'+escapeRE(norm(term))+'(?=$|[^\\p{L}\\p{N}])','u').test(norm(text));
export function findTextEvidence(extracted,card){
 const name=typeof card.name==='string'?card.name.trim():'',terms=name?[{text:name,basis:'full_name'}]:[];
 const gloss=/^(.+?)\s+\(([\p{Script=Arabic}][\s\S]*)\)$/u.exec(name);
 if(gloss&&gloss[1].length>=8&&!/[\/|]/.test(gloss[1]))terms.push({text:gloss[1],basis:'name_without_translated_gloss'});
 const matches=[],blocks=extracted.blocks??[];
 for(const [i,b] of blocks.entries()){
  const term=terms.find(t=>has(b.text,t.text));if(!term)continue;
  const context=blocks.slice(Math.max(0,i-1),i+(extracted.format==='html'&&norm(b.text)===norm(term.text)?8:3)).filter(x=>x.page===b.page).map(x=>x.text).join('\n').slice(0,1800);
  matches.push({basis:term.basis,matchedName:term.text,page:b.page??null,block:b.block,excerpt:b.text.slice(0,1200),context,venueOnSameLine:!!(typeof card.place==='string'&&card.place.trim()&&has(b.text,card.place)),observedTimeTokens:[...new Set(context.match(/\b(?:[01]?\d|2[0-3])[:.][0-5]\d\b/g)??[])],observedDateTokens:[...new Set(context.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4})\b/g)??[])],status:'text_evidence_candidate',scheduleConfirmed:false});
  if(matches.length===4)break;
 }
 return {status:matches.length?'text_evidence_found':'no_text_identity_match',matches};
}
