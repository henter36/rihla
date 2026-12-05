// Store only trip metadata explicitly supplied by the traveler.
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const label=v=>typeof v==='string'&&v.trim().length>0&&v.length<=120;
export function tripMetadata(raw,{errorCode='TRIP_METADATA_INVALID'}={}) {
  const result={};
  const fail=()=>{throw Object.assign(Error(errorCode),{code:errorCode,status:400})};
  for (const k of ['destinationCity','destinationCountry']) {
    if (raw[k]===undefined) {
      continue;
    }
    if (!label(raw[k])) {
      fail();
    }
    result[k]=raw[k].trim();
  }
  if (raw.travelers!==undefined) {
    const t=raw.travelers;
    if (!obj(t)||Object.keys(t).length!==2||!Number.isSafeInteger(t.adults)||t.adults<1||!Number.isSafeInteger(t.children)||t.children<0||!Number.isSafeInteger(t.adults+t.children)) {
      fail();
    }
    result.travelers={adults:t.adults,children:t.children};
  }
  return result;
}
