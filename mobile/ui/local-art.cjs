// V32's own illustrated destinations, not a general search by title.
// A landmark also needs its exact place and street address within that city.
const cities=[
 ['madrid','Europe/Madrid',['مدريد','Madrid']],
 ['barcelona','Europe/Madrid',['برشلونة','Barcelona']],
 ['paris','Europe/Paris',['باريس','Paris']]
];
const landmarks=[
 ['prado','madrid',['Museo Nacional del Prado','Museo del Prado','متحف البرادو','متحف برادو'],['Paseo del Prado s/n','Calle de Ruiz de Alarcón 23'],'28014'],
 ['mayor','madrid',['Plaza Mayor','ساحة مايور','بلازا مايور'],['Plaza Mayor','Plaza Mayor s/n'],'28012'],
 ['san-miguel','madrid',['Mercado de San Miguel','سوق سان ميغيل'],['Plaza de San Miguel s/n'],'28005'],
 ['picasso','barcelona',['Museu Picasso de Barcelona','Museu Picasso','متحف بيكاسو'],['Carrer de Montcada 15-23','C/ Montcada 15-23'],'08003'],
 ['boqueria','barcelona',['Mercat de la Boqueria','Mercat de Sant Josep de la Boqueria','سوق لا بوكيريا'],['Rambla 91','La Rambla 91'],'08001'],
 ['orsay','paris',["Musée d'Orsay",'متحف أورسيه','متحف أورساي'],["1 rue de la Légion-d'Honneur"],'75007'],
 ['aligre','paris',["Marché d'Aligre",'سوق أليغر'],["Place d'Aligre","Rue d'Aligre et Place d'Aligre"],'75012']
];
function norm(text){
 return String(text??'').normalize('NFC').trim().toLowerCase().replaceAll('’',"'").replaceAll('–','-').replaceAll(',',' ').split(/\s+/u).join(' ');
}
function cityArt(city,zone){
 const cityRow=cities.find(([,tz,aliases])=>tz===zone&&aliases.some(name=>norm(name)===norm(city)));
 return cityRow?String(cityRow[0]):null;
}
function matchesName(place,names){
 const label=norm(place);
 const aliases=names.map(name=>norm(name));
 if(aliases.includes(label))return true;
 // Require both names to identify this exact landmark. Never discard a qualifier.
 const pair=/^([^()]+)\(([^()]+)\)$/u.exec(label);
 return Boolean(pair&&aliases.includes(pair[1].trim())&&aliases.includes(pair[2].trim()));
}
function placeArt({city,zone,place,address}){
 const key=cityArt(city,zone);
 if(!key||!address||!place)return null;
 const name=cities.find(([id])=>id===key)[2][1];
 const country=key==='paris'?'France':'Spain';
 const match=landmarks.find(([,id,names,streets,zip])=>id===key&&matchesName(place,names)&&
  streets.some(street=>['',name,zip+' '+name,zip+' '+name+' '+country,...(key==='paris'?[]:[zip+' '+name+' España'])].some(suffix=>
   norm(street+' '+suffix)===norm(address))));
 return match?String(match[0]):null;
}
module.exports={placeArt,cityArt};
