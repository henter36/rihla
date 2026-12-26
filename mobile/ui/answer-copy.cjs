// Only tokenize a display copy. Never follow embedded URLs or change stored claims.
const {safeLink}=require('./traveler-answer.cjs');
const links=/\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>\]،؛)]+/giu;
function copy(value){
 const sources=new Set();
 const text=value.replace(links,(match,label,url)=>{
  const raw=url??match.replace(/[.,;]+$/,'');
  const href=safeLink(raw);
  if(href)sources.add(href);
  if(label&&!/^https?:\/\//i.test(label))return label;
  return url?'':match.slice(raw.length);
 }).replace(/\(\s*\)/g,'').trim();
 return {text,sources:[...sources]};
}
module.exports={copy};
