// Original JPEGs from the approved V32 reference at ce0cb52, without edits.
import React,{useState} from 'react';
import {Image,Linking,Pressable,View} from 'react-native';
import {Txt} from './components';
const {color:c}=require('./tokens.cjs');
const catalog={
 'aligre':{image:require('../assets/v32/aligre.jpg'),...{"author":"James Whisker","license":"CC BY-SA 2.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/2.0","source":"https://commons.wikimedia.org/wiki/File:March%C3%A9_d%27Aligre.jpg"}},
 'barcelona':{image:require('../assets/v32/barcelona.jpg'),...{"author":"M McBey","license":"CC BY 2.0","licenseUrl":"https://creativecommons.org/licenses/by/2.0","source":"https://commons.wikimedia.org/wiki/File:Evening_light_over_Barcelona.jpg"}},
 'boqueria':{image:require('../assets/v32/boqueria.jpg'),...{"author":"Didier Descouens","license":"CC BY-SA 4.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Barcelona_-_Mercat_de_Sant_Josep_%28la_Boqueria%29_-_Entrance.jpg"}},
 'madrid':{image:require('../assets/v32/madrid.jpg'),...{"author":"Zarateman","license":"CC0","licenseUrl":"https://creativecommons.org/publicdomain/zero/1.0/deed.en","source":"https://commons.wikimedia.org/wiki/File:Madrid_-_Sky_Bar_360%C2%BA_%28Hotel_Riu_Plaza_Espa%C3%B1a%29%2C_vistas_19.jpg"}},
 'mayor':{image:require('../assets/v32/mayor.jpg'),...{"author":"Jorge Franganillo","license":"CC BY 2.0","licenseUrl":"https://creativecommons.org/licenses/by/2.0","source":"https://commons.wikimedia.org/wiki/File:Madrid_Plaza_Mayor_%2848733706273%29.jpg"}},
 'orsay':{image:require('../assets/v32/orsay.jpg'),...{"author":"DXR","license":"CC BY-SA 3.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/3.0","source":"https://commons.wikimedia.org/wiki/File:Mus%C3%A9e_d%27Orsay%2C_North-West_view%2C_Paris_7e_140402.jpg"}},
 'paris':{image:require('../assets/v32/paris.jpg'),...{"author":"Yann Caradec from Paris, France","license":"CC BY-SA 2.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/2.0","source":"https://commons.wikimedia.org/wiki/File:La_Tour_Eiffel_vue_de_la_Tour_Saint-Jacques%2C_Paris_ao%C3%BBt_2014_%282%29.jpg"}},
 'picasso':{image:require('../assets/v32/picasso.jpg'),...{"author":"uayebt","license":"CC BY 2.0","licenseUrl":"https://creativecommons.org/licenses/by/2.0","source":"https://commons.wikimedia.org/wiki/File:Museu_Picasso_Barcelona.jpg"}},
 'prado':{image:require('../assets/v32/prado.jpg'),...{"author":"Emilio J. Rodríguez Posada","license":"CC BY-SA 2.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/2.0","source":"https://commons.wikimedia.org/wiki/File:Museo_del_Prado_2016_%2825185969599%29.jpg"}},
 'san-miguel':{image:require('../assets/v32/san-miguel.jpg'),...{"author":"Fernando","license":"CC BY-SA 4.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Mercado_de_San_Miguel_2025.jpg"}},
};
function Credit({href,children}){
 return <Pressable accessibilityRole="link" onPress={()=>Linking.openURL(href).catch(()=>{})}>
  <Txt style={{fontSize:12,color:c.primary,textDecorationLine:'underline'}}>{children}</Txt>
 </Pressable>;
}
export default function LocalPhoto({art,label,fallback=null}){
 const [failed,setFailed]=useState(null);
 const photo=catalog[art];
 if(!photo||failed===art)return fallback;
 return <View testID={'v32-photo-'+art} style={{gap:6}}>
  <Image accessibilityLabel={label} source={photo.image} resizeMode="cover" style={{width:'100%',height:165,borderRadius:14}} onError={()=>setFailed(art)}/>
  <View style={{flexDirection:'row-reverse',flexWrap:'wrap',gap:8}}>
   <Credit href={photo.source}>الصورة · {photo.author}</Credit>
   <Credit href={photo.licenseUrl}>{photo.license}</Credit>
  </View>
 </View>;
}
