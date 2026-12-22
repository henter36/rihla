// Scope and storage rights are checked by public-index before this helper.
// Which query parameters a publisher page may carry is per-source policy
// data. Only the value formats are fixed here: closed, vetted patterns, so a
// policy file can never supply an arbitrary regular expression.
const FORMATS=new Map([
 // OpenText Vignette content/channel identifiers (used by www.madrid.es).
 ['vignette-id',/^[a-f0-9]{16}VgnVCM[a-f0-9]{14}RCRD$/],
 ['positive-integer',/^[1-9]\d{0,9}$/],
 ['literal',null],
]);
const PARAM=/^[A-Za-z0-9]{1,40}$/;
const paramText=value=>typeof value==='string'&&PARAM.test(value);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const within=(path,prefix)=>prefix==='/'||path===prefix||path.startsWith(prefix+'/');

// Returns the canonical rule, or null when the policy carries none.
// Throws (caller maps to INDEX_POLICY_INVALID) on any malformed rule.
export function validatePageQueryRule(rule,policyPathPrefix,validPrefix){
 if(rule===undefined)return null;
 if(!only(rule,['pathPrefix','params'])||!validPrefix(rule.pathPrefix)||!within(rule.pathPrefix,policyPathPrefix)||
  !Array.isArray(rule.params)||rule.params.length<1||rule.params.length>8)throw new TypeError('page query rule');
 const names=new Set();
 const params=rule.params.map(p=>{
  if(!only(p,['name','format','value','required'])||!paramText(p.name)||names.has(p.name)||!FORMATS.has(p.format)||
   typeof p.required!=='boolean'||(p.format==='literal')!==(p.value!==undefined)||
   (p.value!==undefined&&!paramText(p.value)))throw new TypeError('page query param');
  names.add(p.name);
  return p.format==='literal'?{name:p.name,format:p.format,value:p.value,required:p.required}:{name:p.name,format:p.format,required:p.required};
 });
 if(!params.some(p=>p.required))throw new TypeError('page query rule needs a required parameter');
 return {pathPrefix:rule.pathPrefix,params};
}

export function publicPageQueryAllowed(url,rule){
 if(!url.search)return true;
 if(!rule||!within(url.pathname,rule.pathPrefix))return false;
 // Reject escaping, plus signs, extra delimiters and repeated keys instead
 // of accepting the decoded interpretation of potentially ambiguous input.
 if(!/^\?[A-Za-z0-9]+=[A-Za-z0-9]+(?:&[A-Za-z0-9]+=[A-Za-z0-9]+)*$/.test(url.search))return false;
 const allowed=new Map(rule.params.map(p=>[p.name,p])),seen=new Set();
 for(const [key,value] of url.searchParams){
  const p=allowed.get(key);
  if(seen.has(key)||!p||(p.format==='literal'?value!==p.value:!FORMATS.get(p.format).test(value)))return false;
  seen.add(key);
 }
 return rule.params.every(p=>!p.required||seen.has(p.name));
}
