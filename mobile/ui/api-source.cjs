// Live data source for the redesigned shell: same interface as contract-mock
// (get/put, errors carry .status). Talks to the local dev server with its token.
const {wholeSource,validateOperatorConnection,prepareOperatorRequest}=require('./whole-source.cjs');
const ARABIC = /[؀-ۿ]/;

function localToday(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function trimSlashes(value) {
  let root = String(value);
  while (root.endsWith('/')) root = root.slice(0, -1);
  return root;
}

function httpError(status, data) {
  const code = typeof data?.error === 'string' ? data.error : null;
  let message = `خطأ من الخادم (${status})`;
  if (code && ARABIC.test(code)) message = code;
  else if (typeof data?.message === 'string') message = data.message;
  // body: the server's structured refusal (e.g. RouteReviewBlocked on 422) for the screen to explain.
  return Object.assign(new Error(message), {status, code, body: data ?? null});
}

async function send(fetcher, url, init, timeoutMs) {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    return await fetcher(url, {...init, signal: ctrl?.signal});
  } catch (e) {
    const message = e?.name === 'AbortError' ? 'انتهت مهلة الاتصال بالخادم' : 'تعذر الوصول إلى الخادم';
    throw Object.assign(new Error(message), {status: 0, offline: true});
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function referenceHeaders(health) {
  return health?.generationStrategy === 'reference_model' && health.referencePlanVersion === 3
    ? {'X-Rihla-Reference-Plan-Version': '3'} : {};
}

// #786: isolated synthetic fixture. Other hosts must not enter this shell.
function datedFixtureConnection(root,token,health) {
  if(health?.generationStrategy!=='dated_fixture')return false;
  const local=/^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(root);
  const synthetic=health.fixture===true&&health.mode==='synthetic-device-fixture'&&health.providerResponses==='synthetic';
  if(!local||!synthetic||!/^rihla-fixture-[a-f0-9]{48}$/.test(token)){
    throw new Error('اتصال الوجهة المؤرخة متاح فقط لخادم الاختبار المحلي ورمز جلسته المؤقت.');
  }
  return true;
}

// A recorded session can only save its draft or preview/approve a visit edit.
// Even a missing job must never fall back to generation.
function recordedWrite(method,path,id){
 if(method!=='POST')return false;
 return path==='/itineraries/'+id+'/approve'||/^\/trips\/[a-f0-9-]+\/reference-visit-edit\/(?:preview|approve)$/.test(path);
}
function createApiSource({base, token, health, calibration=false, travelerCase=null, fetcher = globalThis.fetch, timeoutMs = 15000}) {
  if (!base || !token) throw new Error('عنوان الخادم والرمز مطلوبان');
  const root = trimSlashes(base);
  const operatorPilot = validateOperatorConnection(root,token,health);
  if(travelerCase)require('./traveler-case.cjs').validateBinding(travelerCase,calibration);
  const rehearsal=calibration?require('./traveler-calibration.cjs'):null;
  if(calibration&&(!operatorPilot||!rehearsal.calibrationHealth(health,calibration,travelerCase)))throw new Error('Unexpected calibration transport');
  const recorded=health?.providerResponses==='operator-pilot-recorded';
  const recordedRequestId=travelerCase?.input?.requestId;
  if(recorded&&(!calibration||travelerCase?.mode!=='recorded'||!recordedRequestId))throw new Error('Recorded traveler session required');
  const datedFixture=datedFixtureConnection(root,token,health);
  const readOnly=calibration&&health.calibrationReadOnly===true;
  async function call(method, path, body) {
    if(recorded&&method!=='GET'&&!recordedWrite(method,path,recordedRequestId))throw httpError(403,{message:'لا يمكن إرسال طلب جديد من النسخة المسجّلة.'});
    if(readOnly&&method!=='GET')throw httpError(403,{message:'هذه النتيجة للقراءة فقط.'});
    const headers = {Authorization: 'Bearer ' + token, ...referenceHeaders(health)};
    const init = {method, headers};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const response = await send(fetcher, root + path, init, timeoutMs);
    const data = await readJson(response);
    if (!response.ok) throw httpError(response.status, data);
    return data;
  }
  const partialRemoval=health?.fixture===true&&health.generationStrategy==='reference_model'&&health.referencePlanVersion===3;
  // The dated fixture has a fixed, server-owned request ID. GET recovers it
  // after a new token is entered; never move credential-bound tab storage.
  const tab = health?.fixture === true&&!datedFixture ? require('./pending-tab.cjs').pendingTab(root, token, health) : null;
  // Read the dedicated fixed ID before dispatch. Even a lost tab must not resend
  // a known job. The server's durable claim still guards host restarts.
  async function acceptOperatorJob(body){
    if(recorded)return call('GET','/itineraries/jobs/'+recordedRequestId);
    const request=rehearsal?rehearsal.prepareCalibration(body,travelerCase):prepareOperatorRequest(body);
    try{return await call('GET','/itineraries/jobs/'+encodeURIComponent(request.requestId))}catch(e){
      if(e.status!==404||e.code!=='NOT_FOUND')throw e;
    }
    return call('POST','/itineraries/jobs',request);
  }
  const acceptWholeJob=operatorPilot?acceptOperatorJob:body=>call('POST','/itineraries/jobs',body);
  const whole=wholeSource(health)?{acceptWholeJob}:{};
  const visitEdit=!readOnly&&wholeSource(health)&&health.referenceVisitEditVersion===1
    ? require('./visit-readback.cjs').editApi(call) : null;
  return {preview: false, ...whole, visitEdit, operatorPilot, datedFixture, partialRemoval, pendingTab: tab, get: path => call('GET', path), put: (path, body) => call('PUT', path, body), post: (path, body) => call('POST', path, body), delete: path => call('DELETE', path)};
}

module.exports = {createApiSource, localToday, referenceHeaders};
