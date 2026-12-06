// Public venue website discovery from an independently configured authority.
// The authority must be an established tourism/municipal directory, not an
// arbitrary citation or a domain named by a model. No dispatch grants here.
import {createHash} from 'node:crypto';
import {approvedURL,fetchPublicPage} from './research-source-inspection.mjs';
import {bookingVenueNodes,matchesBookingVenue} from './booking-contact-discovery.mjs';
const limit=1024*1024;
const text=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n;
const iso=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
function website(raw){
 if(!text(raw,2000)){return null}
 try{
  const u=new URL(raw);
  if(!/^[a-z0-9.-]+\.[a-z]{2,63}$/i.test(u.hostname)){return null}
  return approvedURL(raw,new Set([u.hostname]));
 }catch{return null}
}
function pageEvidence(page,url,now){
 if(page?.url!==url||!iso(page.retrievedAt)||Date.parse(page.retrievedAt)>now||typeof page.html!=='string'||Buffer.byteLength(page.html)>limit){return null}
 return {url,retrievedAt:page.retrievedAt,sha256:createHash('sha256').update(page.html).digest('hex')};
}
const validIdentity=i=>text(i?.name,500)&&text(i.city,200)&&text(i.country,200);
async function readEvidence(url,hosts,fetchPage,clock){
 try{
  const page=await fetchPage(url,{hosts});
  const evidence=pageEvidence(page,url,clock());
  return evidence?{page,evidence}:null;
 }catch{return null}
}
function matchingNodes(page,identity){return bookingVenueNodes(page.html).filter(n=>matchesBookingVenue(n,identity))}
function websiteCandidates(page,identity,authorityHosts){
 return [...new Set(matchingNodes(page,identity).map(n=>website(n.url)).filter(url=>url&&!authorityHosts.has(new URL(url).hostname)))];
}
export async function verifyBookingWebsite({directoryUrl,identity,authorityHosts,fetchPage=fetchPublicPage,clock=Date.now}={}){
 const result=(status,extra={})=>({status,...extra,excludeActivity:false,recipientAuthorized:false});
 if(!validIdentity(identity)||!(authorityHosts instanceof Set)){return result('identity_required')}
 const url=approvedURL(directoryUrl,authorityHosts);
 if(!url){return result('authority_source_required')}
 const directory=await readEvidence(url,authorityHosts,fetchPage,clock);
 if(!directory){return result('authority_unavailable')}
 const candidates=websiteCandidates(directory.page,identity,authorityHosts);
 if(candidates.length!==1){return result(candidates.length?'ambiguous_website':'website_not_established',{candidates,directory:directory.evidence})}
 const rootUrl=candidates[0],host=new URL(rootUrl).hostname;
 // Only a link obtained from the configured independent authority can
 // introduce a host. The existing public DNS/TLS guard remains in force.
 const operator=await readEvidence(rootUrl,new Set([host]),fetchPage,clock);
 if(!operator){return result('operator_unavailable',{rootUrl,directory:directory.evidence})}
 if(!matchingNodes(operator.page,identity).length){return result('operator_identity_review',{rootUrl,directory:directory.evidence,operator:operator.evidence})}
 return result('website_corroborated',{rootUrl,host,directory:directory.evidence,operator:operator.evidence});
}
