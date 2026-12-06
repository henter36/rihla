// Authenticated read-only preview for the isolated traveler fixture.
// Do not advertise an address, verified sender or OAuth capability until
// a real receiver is configured and its sender registry is implemented.
export function fixtureBookingInbox(store){
 return {address:null,verifiedSenders:0,status:'not_configured',items:store.listBookingInboxItems()};
}
export function handleFixtureBookingInbox(res,scope,rawStore){
 function send(status,value){
  if(res.destroyed||res.writableEnded){return}
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(value));
 }
 try{
  const data=fixtureBookingInbox(scope.guardStore(rawStore));
  scope.assertLive();
  send(200,data);
 }catch{
  if(!scope.authorized()){return send(401,{error:'SESSION_NOT_LIVE'})}
  send(503,{error:'BOOKING_INBOX_UNAVAILABLE'});
 }
}
