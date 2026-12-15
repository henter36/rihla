"""Optional #606 cold start experiment. Uses the same dependencies as day_edit_browser_check."""
import json
import os
import subprocess
from tempfile import TemporaryDirectory
from pathlib import Path
from playwright.sync_api import sync_playwright
from day_edit_browser_check import BOOT, client_script


def storage_script():
    # Use the actual web code. Supply platform and SHA-256 in place of native Expo imports.
    source = Path('mobile/ui/offline-store.js').read_text(encoding='utf8')
    module = '\n'.join(line for line in source.splitlines() if not line.startswith('import '))
    return """async config=>{
        const Platform={OS:'web'};
        const Crypto={CryptoDigestAlgorithm:{SHA256:'SHA-256'},digestStringAsync:async (algorithm,data)=>{
          const hash=await crypto.subtle.digest(algorithm,new TextEncoder().encode(data));
          return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
        }};
    """ + module.replace('export async function openOfflineStore', 'async function openOfflineStore') + """
        window.store=await openOfflineStore(config);
    }"""


def run(pw, profile, config):
    session = {key: config[key] for key in ('base', 'token')}
    url = session['base'] + '/test-document'
    context = None

    def restart():
        nonlocal context
        if context is not None:
            context.close()
        context = pw.chromium.launch_persistent_context(
            profile, executable_path=os.getenv('CHROMIUM_PATH'), args=['--disable-gpu'])
        tab = context.new_page()
        tab.route(url, lambda r: r.fulfill(status=200, content_type='text/html', body='<title>Resume</title>'))
        tab.goto(url)
        tab.evaluate(client_script(), session)
        tab.evaluate(storage_script(), session)
        return tab

    def lose_reply(op):
        def cut(route):
            response = route.fetch()
            assert response.status == 200
            assert response.headers['cache-control'] == 'no-store'
            route.abort('connectionreset')
        page.route(session['base']+'/unified-trip-fixture/day-edits/'+op, cut, times=1)
        assert page.evaluate("""async op=>{
            try{await post(op,window.outgoing);return false}catch(error){return error.offline}
        }""", op)

    try:
        page = restart()
        # Only the first page gets the original synthetic traveler request.
        draft = page.evaluate("""async body=>{
          store.savePending(JSON.stringify({v:1,requestId:body.requestId,savedAt:Date.now(),
              destination:body.context.destination.value,flexible:{body}}));
          return api.start(body);
        }""", config['request'])
        assert page.evaluate('fx.flexibleResume(JSON.parse(store.loadPending()))!==null')
        page = restart()
        missing = page.evaluate('store.loadPending()===null')
        print('Web pending record missing after Chromium restart:', missing)
        recovered = page.evaluate("""async ()=>{
          const {drafts,edits}=await source.get('/lab/resume');
          if(drafts.length!==1||edits.length)throw Error('Unexpected pending work');
          window.draft=drafts[0];
          return window.draft;
        }""")
        assert recovered == draft
        original = page.evaluate("""async ()=>{
          const trip=await api.save(fx.attemptView(draft,draft.requestId).save);
          const day=trip.plan.suggestedProgram.days[1];
          window.outgoing={requestId:crypto.randomUUID(),tripId:trip.id,baseRevision:trip.revision,
             dayId:day.id,change:{kind:'replace',reason:'rain',visitId:day.visits[0].id}};
          return trip;
        }""")
        lose_reply('preview')
        page = restart()
        preview = page.evaluate("""async ()=>{
          const {drafts,edits}=await source.get('/lab/resume');
          if(drafts.length||edits.length!==1)throw Error('Unexpected pending work');
          window.review=edits[0];
          return review;
        }""")
        assert preview['status']=='ready'
        assert page.evaluate('api.read(review.tripId)') == original
        # An explicit, separate simulated approval, never part of recovery.
        page.evaluate("""()=>{
          const {requestId,tripId,dayId,baseRevision,previewId}=review;
          window.outgoing={requestId,tripId,dayId,baseRevision,previewId,
              decisionId:crypto.randomUUID(),decision:'approve'};
        }""")
        lose_reply('decision')
        page = restart()
        assert page.evaluate("source.get('/lab/resume')") == {'drafts': [], 'edits': []}
        saved = page.evaluate("""async ()=>{
          const {trips}=await api.list();
          if(trips.length!==1)throw Error('Expected one trip');
          return api.read(trips[0].id);
        }""")
        assert saved['id']==original['id'] and saved['revision']==2
        assert saved['plan']['suggestedProgram']['days'][1]==preview['days'][0]
        assert saved['plan']['suggestedDates']==original['plan']['suggestedDates']
        print('Draft, preview and saved trip recovered across three browser restarts using session only')
    finally:
        if context is not None:
            context.close()


if __name__=='__main__':
    with subprocess.Popen(['node','--input-type=module','-e',BOOT],stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE,text=True) as proc:
        try:
            lab=json.loads(proc.stdout.readline())
            with TemporaryDirectory() as directory, sync_playwright() as pw:
                run(pw, directory, lab)
            proc.stdin.write('done\n')
            proc.stdin.flush()
            assert json.loads(proc.stdout.readline()) == [1,1]
            print('One synthetic generation, one synthetic edit')
        finally:
            if proc.poll() is None:
                proc.terminate()
