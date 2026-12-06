// Shared bounded JSON reader and private response headers for owner-session routes.
export async function readOwnerJson(req,{tooLarge,invalid}){
 const chunks=[];let size=0;
 for await(const chunk of req){
  size+=chunk.length;
  if(size>4096){throw Object.assign(new Error(tooLarge),{code:tooLarge,status:413})}
  chunks.push(chunk);
 }
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
 catch{throw Object.assign(new Error(invalid),{code:invalid,status:400})}
}
export function sendOwnerJson(res,status,data){
 if(res.destroyed||res.writableEnded){return}
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(data));
}
