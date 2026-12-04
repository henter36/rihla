// Explicit coordinates only; no parsing maps links or guessing an entrance.
export function coordinates(x){
 if(!x||typeof x!=='object'||Array.isArray(x))return null;
 const {latitude,longitude}=x;
 return typeof latitude==='number'&&Number.isFinite(latitude)&&Math.abs(latitude)<=90&&typeof longitude==='number'&&Number.isFinite(longitude)&&Math.abs(longitude)<=180?{latitude,longitude}:null;
}
export function waypoint(placeId,point){
 if(placeId!==undefined&&point!==undefined)return null;
 if(typeof placeId==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(placeId))return {placeId};
 const p=coordinates(point);return p?{location:{latLng:p}}:null;
}
