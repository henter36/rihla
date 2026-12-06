// «بياناتي والخصوصية» state and requests (#30), outside the shell to keep it readable.
// Every change is sent with confirm:true; a 409 refreshes the summary.
import React,{useState} from 'react';
import PrivacyScreen from './screens/PrivacyScreen';
import {saveExport} from './export-file';
const pv=require('./privacy-model.cjs');
const om=require('./offline-model.cjs');

const EMPTY={summary:null,loading:false,busy:false,error:null};

export function usePrivacy({source,offline,setNote}){
 const [privacy,setPrivacy]=useState(null);// {summary,loading,busy,error}
 const openPrivacy=()=>{
  if(offline){setNote(om.BLOCKED);return}
  setPrivacy({summary:null,loading:true,busy:false,error:null});
  // proposed endpoint (#30): absent on servers that have not shipped it yet
  source.get('/me/privacy').then(summary=>setPrivacy({...EMPTY,summary})).catch(()=>setPrivacy(EMPTY));
 };
 const keepPrivacy=summary=>setPrivacy(p=>p&&{...p,summary});
 const privacyFailed=e=>setPrivacy(p=>p&&{...p,busy:false,error:pv.privacyError(e)});
 const downloadExport=id=>{
  if(offline){setPrivacy(p=>p&&{...p,error:om.BLOCKED});return}
  setPrivacy(p=>({...p,busy:true,error:null}));
  source.get(`/me/privacy/requests/${encodeURIComponent(id)}/export`)
   .then(saveExport)
   .then(()=>setPrivacy(p=>p&&{...p,busy:false}))
   .catch(privacyFailed);
 };
 const refreshPrivacy=()=>source.get('/me/privacy').then(keepPrivacy).catch(()=>null);
 const sendPrivacy=(path,body,done)=>{
  if(offline){setPrivacy(p=>p&&{...p,error:om.BLOCKED});return}
  setPrivacy(p=>({...p,busy:true,error:null}));
  source.post(path,{...body,confirm:true})
   .then(summary=>{setPrivacy({...EMPTY,summary});done();setNote('أُرسل الطلب.')})
   .catch(e=>{
    privacyFailed(e);
    if(e.status===409)refreshPrivacy();
   });
 };
 const closePrivacy=()=>setPrivacy(null);
 return {privacy,openPrivacy,closePrivacy,sendPrivacy,downloadExport};
}

const enc=encodeURIComponent;
export function PrivacyArea({privacy,preview,closePrivacy,sendPrivacy,downloadExport}){
 const view=privacy.loading?pv.LOADING:pv.privacyView(privacy.summary);
 return <PrivacyScreen view={view} busy={privacy.busy} error={privacy.error} preview={preview} onBack={closePrivacy}
  onRevoke={(id,done)=>sendPrivacy(`/me/privacy/integrations/${enc(id)}/revoke`,{},done)}
  onRequest={(kind,done)=>sendPrivacy('/me/privacy/requests',{kind},done)}
  onCancelRequest={(id,done)=>sendPrivacy(`/me/privacy/requests/${enc(id)}/cancel`,{},done)}
  onDownload={downloadExport}/>;
}
