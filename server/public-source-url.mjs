// Scope and storage rights are checked by public-index before this helper.
// Accept only known public navigation parameters, never arbitrary query values.
const madridPageId=/^[a-f0-9]{16}VgnVCM[a-f0-9]{14}RCRD$/;
const madridQueryRules=new Map([
 ['vgnextoid',madridPageId],
 ['vgnextchannel',madridPageId],
 ['idCapitulo',/^[1-9][0-9]{0,9}$/],
 ['vgnextfmt',/^default$/],
]);
export function publicPageQueryAllowed(url){
 if(!url.search)return true;
 if(url.hostname!=='www.madrid.es'||!url.pathname.startsWith('/portales/munimadrid/es/Inicio/'))return false;
 // Reject escaping, plus signs, extra delimiters and repeated keys instead
 // of accepting the decoded interpretation of potentially ambiguous input.
 if(!/^\?[A-Za-z0-9]+=[A-Za-z0-9]+(?:&[A-Za-z0-9]+=[A-Za-z0-9]+)*$/.test(url.search))return false;
 const seen=new Set();
 for(const [key,value] of url.searchParams){
  if(seen.has(key)||!madridQueryRules.get(key)?.test(value))return false;
  seen.add(key);
 }
 return seen.has('vgnextoid')&&seen.has('vgnextchannel');
}
