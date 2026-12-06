// Owner-session booking HTTP adapter. No shared-token or public mail API.
const fail=(code,status)=>Object.assign(new Error(code),{code,status});
const pathPattern=/^\/trips\/([A-Za-z0-9_-]{1,200})\/booking-requests(?:\/([A-Za-z0-9_-]{1,128})\/(approve|cancel|messages))?$/;
export const bookingRequestPath=path=>pathPattern.test(path);
async function readRequest(req){
 const chunks=[];let size=0;
 for await(const chunk of req){
  size+=chunk.length;
  if(size>4096){throw fail('BOOKING_REQUEST_TOO_LARGE',413)}
  chunks.push(chunk);
 }
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
 catch{throw fail('BOOKING_REQUEST_INPUT_INVALID',400)}
}
function send(res,status,data){
 if(res.destroyed||res.writableEnded){return}
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(data));
}
async function execute(req,scope,service,tripId,id,action){
 if(req.method==='GET'){
  if(!action){return {status:200,value:service.list(tripId)}}
  if(action==='messages'){return {status:200,value:service.messages(tripId,id)}}
 }
 if(req.method!=='POST'||action==='messages'){throw fail('NOT_FOUND',404)}
 const input=await readRequest(req);
 scope.assertLive();
 if(action==='approve'){return {status:200,value:await service.approve(tripId,id,input)}}
 if(action==='cancel'){return {status:200,value:service.cancel(tripId,id,input)}}
 return {status:201,value:service.create(tripId,input)};
}
export async function handleBookingRequestHttp(req,res,scope,service){
 try{
  if(!service){throw fail('BOOKING_DISPATCH_UNAVAILABLE',503)}
  if(req.url.includes('?')){throw fail('BOOKING_REQUEST_QUERY_INVALID',400)}
  const matched=pathPattern.exec(req.url);
  if(!matched){throw fail('NOT_FOUND',404)}
  const [,tripId,id,action]=matched;
  const {status,value}=await execute(req,scope,service,tripId,id,action);
  scope.assertLive();
  send(res,status,value);
 }catch(e){
  if(!scope.authorized()){return send(res,401,{error:'SESSION_NOT_LIVE'})}
  const status=[400,404,409,413,503].includes(e?.status)?e.status:409;
  const code=typeof e?.code==='string'&&/^BOOKING_[A-Z_]+$/.test(e.code)?e.code:'BOOKING_REQUEST_UNAVAILABLE';
  send(res,status,{error:e?.code==='TRIP_NOT_FOUND'?'TRIP_NOT_FOUND':code});
 }
}
