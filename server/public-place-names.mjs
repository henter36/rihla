// Reviewed Arabic/Latin spellings of the same city, for reading the public
// library only. Stored records, source identity and duplicate checks keep the
// name that the source supplied. Not a geocoder: an unlisted city matches its
// own spelling exactly as before, and a country still has to agree separately.
const CITIES=[
 ['مدريد','Madrid'],['برشلونة','Barcelona'],['جيرونا','Girona'],['إشبيلية','Seville','Sevilla'],['غرناطة','Granada'],
 ['فالنسيا','بلنسية','Valencia'],['باريس','Paris'],['نيس','Nice'],['لندن','London'],['إدنبرة','Edinburgh'],
 ['روما','Rome','Roma'],['ميلانو','Milan','Milano'],['فلورنسا','Florence','Firenze'],['البندقية','فينيسيا','Venice','Venezia'],
 ['فيينا','Vienna','Wien'],['أمستردام','Amsterdam'],['إسطنبول','Istanbul'],['دبي','Dubai'],['أبوظبي','أبو ظبي','Abu Dhabi'],
 ['القاهرة','Cairo'],['الرياض','Riyadh'],['جدة','Jeddah','Jiddah'],['أبها','Abha'],['العلا','AlUla','Al Ula','Al-Ula'],
 ['كوالالمبور','كوالا لمبور','Kuala Lumpur'],['لنكاوي','Langkawi'],['طوكيو','Tokyo'],['كيوتو','Kyoto'],
 ['بانكوك','Bangkok'],['بوكيت','Phuket'],['جاكرتا','Jakarta'],['بالي','Bali'],['تبليسي','Tbilisi'],['باكو','Baku'],
];
// Common short forms that the Unicode region data does not carry.
const COUNTRY_FORMS=[['SA','السعودية','KSA'],['AE','الإمارات','UAE'],['GB','بريطانيا','UK','Britain','Great Britain'],
 ['US','أمريكا','الولايات المتحدة الأمريكية','USA','United States of America'],['TR','Turkey'],['CZ','جمهورية التشيك','Czech Republic']];
const exact=name=>name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
// Spelling marks only (hamza, tashkeel, tatweel, final ة/ى, Latin accents).
const fold=name=>exact(name).normalize('NFD').replace(/[\p{M}\u0640]/gu,'').replaceAll('ة','ه').replaceAll('ى','ي');

function countryNames(){
 const languages=['en','ar'].map(language=>new Intl.DisplayNames([language],{type:'region',fallback:'none'}));
 const letters=[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],names=new Map();
 for(const code of letters.flatMap(a=>letters.map(b=>a+b))){
  const [english,arabic]=languages.map(language=>language.of(code));
  if(!english)continue;
  // Retired codes share the current country's English name.
  for(const name of [code,english,arabic])if(name)names.set(fold(name),fold(english));
 }
 for(const [code,...forms] of COUNTRY_FORMS)for(const form of forms)names.set(fold(form),names.get(fold(code)));
 return names;
}
const cities=new Map(CITIES.flatMap(names=>names.map(name=>[fold(name),fold(names.at(-1))])));
const countries=countryNames();

export const cityKey=name=>cities.get(fold(name))??exact(name);
export const countryKey=name=>countries.get(fold(name))??exact(name);
