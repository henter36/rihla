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
// Only render links attached to this card. Keep source claims in the archive.
function cardSources(item){
 const inline=[item.title,item.description,item.note,item.name,item.area,item.address,item.room]
  .filter(value=>typeof value==='string').flatMap(value=>copy(value).sources);
 const shown=new Set([...inline,safeLink(item.bookingUrl)]);
 const records=[item.price,item.pricePerNight,item,item.place,item.from,item.to,item.departurePlace,item.arrivalPlace];
 const urls=records.flatMap(record=>record?.evidence??[]).map(e=>safeLink(e?.url));
 return [...new Set(urls.filter(url=>url&&!shown.has(url)))];
}
module.exports={copy,cardSources};
