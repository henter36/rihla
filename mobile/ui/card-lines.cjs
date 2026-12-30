// Text can repeat, for example when two segments have the same travel note.
// Moving an unrelated line must not change the identity of either occurrence.
function cardLines(lines){
 const counts=new Map();
 return lines.map(text=>{
  const occurrence=(counts.get(text)??0)+1;
  counts.set(text,occurrence);
  return {text,key:JSON.stringify([text,occurrence])};
 });
}
module.exports={cardLines};
