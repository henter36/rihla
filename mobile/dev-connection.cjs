// Explicit development endpoint. No public URL, credentials, path or query.
function privateIPv4(s){
 if(typeof s!=='string'||!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(s))return false;
 const a=s.split('.').map(Number);return a.every(n=>n<=255)&&(a[0]===10||a[0]===172&&a[1]>=16&&a[1]<=31||a[0]===192&&a[1]===168);
}
function normalizeEndpoint(value){
 if(typeof value!=='string')throw Error('عنوان خادم غير صالح');
 const s=value.trim();
 if(/^http:\/\/(?:127\.0\.0\.1|10\.0\.2\.2|localhost):(?:8787|8788)$/.test(s))return {base:s,fixture:s.endsWith(':8788')};
 const m=/^https:\/\/([0-9.]+):8788$/.exec(s);
 if(m&&privateIPv4(m[1]))return {base:s,fixture:true};
 throw Error('يسمح فقط بعنوان المحاكي المحلي أو HTTPS على شبكة خاصة بالمنفذ 8788');
}
module.exports={privateIPv4,normalizeEndpoint};
