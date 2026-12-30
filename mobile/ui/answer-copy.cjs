// Tokenize only the display copy, never modify archived claims.
const {safeLink}=require('./traveler-answer.cjs');
const links=/https?:\/\/[^\s<>\]،؛)]+/giu;
function copy(value){
 const sources=new Set();
 let cursor=0,text='';
 for(const {0:match,index} of value.matchAll(links)){
  const before=value.slice(cursor,index);
  let end=match.length;
  while(end&&'.,;'.includes(match[end-1]))end--;
  const href=safeLink(match.slice(0,end));
  if(href)sources.add(href);
  cursor=index+match.length;
  const start=before.endsWith('](')&&value[cursor]===')'?before.lastIndexOf('['):-1;
  if(start>=0){
   text+=before.slice(0,start)+before.slice(start+1,-2);
   cursor++;
  }else text+=before+match.slice(end);
 }
 text+=value.slice(cursor);
 return {text:text.replaceAll('()','').trim(),sources:[...sources]};
}
function timeChangeLabel(title,start){
 return 'غيّر وقت '+(copy(title).text||'الزيارة')+' إلى '+start;
}
module.exports={copy,timeChangeLabel};
