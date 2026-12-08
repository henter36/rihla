// Language preference is a retrieval hint, never proof of place identity.
// Google Maps supported language codes: https://developers.google.com/maps/faq#languagesupport
const supported=new Set('af sq am ar hy az eu be bn bs bg my ca zh zh-CN zh-HK zh-TW hr cs da nl en en-AU en-GB et fa fi fil fr fr-CA gl ka de el gu iw hi hu is id it ja kn kk km ko ky lo lv lt mk ms ml mr mn ne no pl pt pt-BR pt-PT pa ro ru sr sr-Latn si sk sl es es-419 sw sv ta te th tr uk ur uz vi zu'.split(' '));
export function supportedPlaceLanguage(raw){
 if(typeof raw!=='string')return null;
 try{
  const locale=new Intl.Locale(raw);
  const canonical=locale.baseName;
  if(supported.has(canonical))return canonical;
  // Google lists Hebrew under its historical code.
  if(locale.language==='he')return 'iw';
  if(locale.language==='zh'&&locale.script==='Hant')return 'zh-TW';
  if(locale.language==='zh'&&locale.script==='Hans')return 'zh-CN';
  if(supported.has(locale.language))return locale.language;
 }catch{/* an unsupported hint must not block search */}
 return null;
}
export function registeredPlaceLanguage(registry,sourceRef){
 if(!registry||!sourceRef)return null;
 try{
  const u=new URL(sourceRef);
  if(u.protocol!=='https:'||u.username||u.password||u.port)return null;
  const matches=(registry.categories??[]).filter(c=>c.access==='public_review_allowed').flatMap(c=>c.sources??[]).filter(s=>u.hostname===s.host&&(s.pathPrefix==='/'||u.pathname===s.pathPrefix||u.pathname.startsWith(s.pathPrefix+'/')));
  const specific=matches.toSorted((a,b)=>b.pathPrefix.length-a.pathPrefix.length)[0];
  return supportedPlaceLanguage(specific?.language);
 }catch{return null}
}
export function preparedPlaceLanguage(registry,sourceRef){
 if(!registry)return 'ar';
 const registered=registeredPlaceLanguage(registry,sourceRef);
 if(registered)return registered;
 const languages=[...new Set((registry.languages??[]).map(value=>supportedPlaceLanguage(value)).filter(Boolean))];
 // Do not guess one language of a multilingual destination. Preserve
 // ordinary Arabic behavior when no unambiguous preference is configured.
 return languages.length===1?languages[0]:'ar';
}
