// Match a wall clock against the selected IANA zone. No default to the device.
// Around a DST transition both offsets may work, or neither may work.
const DAY=86400000;
function offsetAt(fmt,instant){
 const parts=Object.fromEntries(fmt.formatToParts(instant).map(p=>[p.type,p.value]));
 return Date.UTC(+parts.year,+parts.month-1,+parts.day,+parts.hour,+parts.minute)-instant;
}
function signed(ms){
 const minutes=Math.abs(ms/60000),pad=v=>String(v).padStart(2,'0');
 return (ms<0?'-':'+')+pad(Math.floor(minutes/60))+':'+pad(minutes%60);
}
function offsetsFor(zone,date,time){
 if(!zone||!date||!time)return [];
 const local=Date.parse(date+'T'+time+':00Z');
 if(!Number.isFinite(local))return [];
 const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'numeric',day:'numeric',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const unique=new Set([local-DAY,local,local+DAY].map(at=>offsetAt(fmt,at)));
 return [...unique].filter(ms=>offsetAt(fmt,local-ms)===ms).map(ms=>signed(ms));
}
function localPoint(point,zone){
 if(!point||!zone||!point.time)return point;
 let offsets;
 try{offsets=offsetsFor(zone.trim(),point.date,point.time)}
 catch{throw new Error('راجع المنطقة الزمنية للبرنامج.')}
 if(!offsets.length)throw new Error('هذه الساعة غير موجودة في ذلك اليوم بالتوقيت المحلي.');
 if(point.offset&&!offsets.includes(point.offset))throw new Error('فرق التوقيت لا يطابق التاريخ والمنطقة المحددين.');
 if(offsets.length>1&&!point.offset)throw new Error('تتكرر هذه الساعة محليًا. حدّد فرق التوقيت المقصود.');
 return {...point,offset:point.offset||offsets[0]};
}
module.exports={localPoint,offsetsFor};
