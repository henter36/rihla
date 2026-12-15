"""Optional Chromium transport test. From repository root after the usual core build.
Requires Python Playwright and Chromium (optional CHROMIUM_PATH). No app screen is rendered.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import subprocess
import json
import os

BOOT = """
import {webLab} from './tests/day-edit-web-lab.mjs';
const clean=[];
const lab=await webLab({after:f=>clean.unshift(f)});
console.log(JSON.stringify(lab));
process.stdin.once('data',async()=>{
 console.log(JSON.stringify(lab.counts()));
 for(const close of clean)await close();
});
"""
def client_script():
    parts = ["const modules={}; const require=k=>modules[k];"]
    for name in ('format','trip-request-model','reference-plan-view','unified-trip-client','unified-fixture-client','api-source'):
        path = Path('mobile/ui') / (name+'.cjs')
        parts.append("(()=>{const module={};\n"+path.read_text(encoding='utf8')+"\nmodules['./"+path.name+"']=module.exports;})();")
    parts.append("""
    window.fx=require('./unified-fixture-client.cjs');
    window.source=require('./api-source.cjs').createApiSource(config);
    window.api=fx.fixtureApi(source);
    window.post=(op,data)=>source.post(fx.BASE+'/day-edits/'+op,data);
    """)
    return 'config=>{'+''.join(parts)+'}'

def exercise(browser,lab):
    page=None
    url=lab['base']+'/test-document'
    def reopen():
        nonlocal page
        if page is not None:
            page.close()
        page=browser.new_page()
        page.route(url,lambda route:route.fulfill(status=200,content_type='text/html',body='<title>Transport test</title>'))
        page.goto(url)
        page.evaluate(client_script(),lab)
    def lose_reply(op,body):
        def drop(route):
            result=route.fetch()
            assert result.status==200
            assert result.headers['cache-control']=='no-store'
            route.abort('connectionreset')
        page.route(lab['base']+'/unified-trip-fixture/day-edits/'+op,drop,times=1)
        assert page.evaluate("async ([op,data])=>{try{await post(op,data);return false}catch(e){return e.offline}}",[op,body])
        reopen()
        return page.evaluate("([op,data])=>post(op,data)",[op,body])
    reopen()
    request=lab['request']
    draft=page.evaluate("r=>api.start(r)",request)
    reopen()
    assert page.evaluate("r=>api.recover(r)",request)==draft
    save=page.evaluate("d=>fx.attemptView(d,d.requestId).save",draft)
    trip=page.evaluate("s=>api.save(s)",save)
    day=trip['plan']['suggestedProgram']['days'][1]
    ids=dict(requestId=page.evaluate('crypto.randomUUID()'),tripId=trip['id'],baseRevision=trip['revision'],dayId=day['id'])
    preview=lose_reply('preview',dict(ids,change=dict(kind='replace',visitId=day['visits'][0]['id'],reason='rain')))
    assert preview['status']=='ready'
    assert page.evaluate('id=>api.read(id)',trip['id'])==trip
    receipt=lose_reply('decision',dict(ids,previewId=preview['previewId'],decision='approve',decisionId=page.evaluate('crypto.randomUUID()')))
    reopen()
    saved=page.evaluate('id=>api.read(id)',trip['id'])
    assert receipt['revision']==saved['revision']==2
    assert saved['plan']['suggestedProgram']['days'][1]==preview['days'][0]
    assert page.evaluate('s=>api.save(s)',save)==saved
    trips=page.evaluate('api.list()')['trips']
    assert len(trips)==1 and trips[0]['revision']==2 and trips[0]['id']==trip['id']
    view=page.evaluate('s=>fx.savedView(s)',saved)
    assert view['plan']['cost'] is None
    assert 'معرض تجريبي' in json.dumps(view['plan']['program']['days'][1],ensure_ascii=False)
    assert 'تواريخ مقترحة' in page.evaluate('async()=>fx.savedList(await api.list())[0].text')
    assert saved['plan']['estimatedCost'] is None
    assert saved['plan']['suggestedDates']==trip['plan']['suggestedDates']
    print('Chromium',browser.version,'recovered draft, lost preview and decision responses, one trip at revision 2')

if __name__=='__main__':
    with subprocess.Popen(['node','--input-type=module','-e',BOOT],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as proc:
        try:
            config=json.loads(proc.stdout.readline())
            with sync_playwright() as pw:
                browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--disable-gpu'])
                exercise(browser,config)
                browser.close()
            proc.stdin.write('done\n')
            proc.stdin.flush()
            assert json.loads(proc.stdout.readline())==[1,1]
            print('One synthetic generation, one synthetic edit')
        finally:
            if proc.poll() is None:
                proc.terminate()
