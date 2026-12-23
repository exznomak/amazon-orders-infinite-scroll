// Real Chromium DOM/interaction checks against intercepted fixture pages only.
// Run: CHROMIUM=/usr/bin/google-chrome node tests/browser.cjs
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const fixture=require('./fixtures/orders.cjs');
const extensionDir=process.env.AOS_EXTENSION_DIR ? path.resolve(process.env.AOS_EXTENSION_DIR) : null;
const artifactDir=process.env.AOS_ARTIFACT_DIR ? path.resolve(process.env.AOS_ARTIFACT_DIR) : null;
const performanceOrders=Number(process.env.AOS_PERF_ORDERS||0);
const responseDelayMs=Number(process.env.AOS_RESPONSE_DELAY_MS||0);
assert.ok(Number.isFinite(responseDelayMs)&&responseDelayMs>=0&&responseDelayMs<=5000,'Fixture delay: 0–5000 ms');
assert.ok([0,10,25,50].includes(performanceOrders),'Performance sizes: 10, 25, or 50');
if(artifactDir)fs.mkdirSync(artifactDir,{recursive:true});
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'aos-browser-'));
const browser=spawn(process.env.CHROMIUM||'/usr/bin/google-chrome',[
  '--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',
  '--no-first-run','--no-default-browser-check','--disable-background-networking',
  ...(extensionDir ? ['--enable-unsafe-extension-debugging'] : []),
  '--remote-debugging-pipe','--user-data-dir='+profile,'about:blank'
],{stdio:['ignore','ignore','pipe','pipe','pipe']});
let seq=0,buffer='',session,stderr='',failed=false;
const pending=new Map(),requests=[],exceptions=[];
browser.stderr.on('data',data=>{stderr=(stderr+data).slice(-4000)});
function abort(error){failed=true;for(const job of pending.values())job.reject(error);pending.clear()}
browser.on('error',abort);
browser.on('exit',(code,signal)=>abort(new Error(`Chrome exited (${code??signal}). ${stderr}`)));
function send(method,params={},sessionId=session){
  return new Promise((resolve,reject)=>{
    if(failed)return reject(new Error('Chrome unavailable. '+stderr));
    const id=++seq;
    const timeout=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout: '+method))},30000);
    pending.set(id,{resolve:value=>{clearTimeout(timeout);resolve(value)},reject:error=>{clearTimeout(timeout);reject(error)}});
    browser.stdio[3].write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0');
  });
}
browser.stdio[3].on('error',abort);
browser.stdio[4].on('error',abort);
browser.stdio[4].on('data',data=>{
  buffer+=data;
  let end;
  while((end=buffer.indexOf('\0'))>=0){
    const raw=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!raw)continue;
    const message=JSON.parse(raw);
    if(message.id){const job=pending.get(message.id);pending.delete(message.id);if(job)(message.error?job.reject(new Error(JSON.stringify(message.error))):job.resolve(message.result));continue}
    if(message.method==='Runtime.exceptionThrown')exceptions.push(message.params.exceptionDetails.text+' '+(message.params.exceptionDetails.exception?.description||''));
    if(message.method==='Fetch.requestPaused'){
      const {requestId,request}=message.params;const url=new URL(request.url);
      let body='',status=200;
      if(url.origin==='https://www.amazon.com'&&url.pathname==='/your-orders/orders'){
        requests.push({url:request.url,time:Date.now()});body=fixture(request.url,performanceOrders);
      }else if(url.origin==='https://www.amazon.com'&&url.pathname.startsWith('/fixture/')){
        body='<html><body>Native navigation reached '+url.pathname+'</body></html>';
      }else{status=404;body='Blocked non-fixture request'}
      const fulfill=()=>send('Fetch.fulfillRequest',{requestId,responseCode:status,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from(body).toString('base64')},message.sessionId).catch(abort);
      if(responseDelayMs&&url.pathname==='/your-orders/orders')setTimeout(fulfill,responseDelayMs);
      else fulfill();
    }
  }
});
const evaluate=async expression=>{
  const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
  return result.result.value;
};
async function waitFor(expression,timeout=30000,diagnostics=null){
  const deadline=Date.now()+timeout;
  while(Date.now()<deadline){if(await evaluate(expression))return;await new Promise(resolve=>setTimeout(resolve,100))}
  const details=diagnostics?'\nLayout diagnostics: '+JSON.stringify(await evaluate(diagnostics),null,2):'';
  throw new Error('Timed out waiting for '+expression+details);
}
function layoutFailures(){
  return [...document.querySelectorAll('#aos-sorted iframe')].flatMap(frame=>{
    const doc=frame.contentDocument,root=doc.documentElement,style=doc.defaultView.getComputedStyle(root);
    const conditions=[];
    if(style.overflowX!=='hidden'||style.overflowY!=='hidden')conditions.push('root overflow is not hidden');
    if(root.scrollWidth>root.clientWidth+1)conditions.push('document exceeds frame width');
    if(root.scrollHeight>frame.clientHeight+1)conditions.push('document exceeds frame height');
    const controls=[...doc.querySelectorAll('.order-card button,.order-card a,.order-card input')]
      .filter(el=>el.getClientRects().length).flatMap(el=>{
        const r=el.getBoundingClientRect();
        return r.left>=-1&&r.right<=root.clientWidth+1&&r.top>=-1&&r.bottom<=frame.clientHeight+1 ? [] :
          [{tag:el.tagName,className:el.className,left:r.left,right:r.right,top:r.top,bottom:r.bottom}];
      });
    if(controls.length)conditions.push('controls exceed frame bounds');
    return conditions.length ? [{order:frame.parentElement.dataset.aosOrder,viewport:{width:innerWidth,height:innerHeight},
      frame:{width:frame.clientWidth,height:frame.clientHeight},root:{width:root.clientWidth,scrollWidth:root.scrollWidth,scrollHeight:root.scrollHeight},
      overflow:{x:style.overflowX,y:style.overflowY},conditions,controls}] : [];
  });
}
const layoutReport=`(${layoutFailures.toString()})()`;
const waitForLayout=()=>waitFor(`${layoutReport}.length===0`,30000,layoutReport);
async function capture(name){
  if(!artifactDir)return;
  await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  await evaluate(`(()=>{let label=document.querySelector('#aos-demo-label');if(!label){label=document.createElement('div');label.id='aos-demo-label';label.textContent='SYNTHETIC DEMO · NOT A LIVE AMAZON ACCOUNT';label.style.cssText='position:fixed;top:12px;right:24px;background:#132e36;color:white;padding:8px 12px;font:12px Arial;z-index:2147483647;pointer-events:none';document.body.append(label)}})()`);
  const offset=await evaluate(`({x:scrollX,y:scrollY})`);
  const {data}=await send('Page.captureScreenshot',{format:'png',clip:{...offset,width:1280,height:800,scale:1},captureBeyondViewport:false});
  fs.writeFileSync(path.join(artifactDir,name+'.png'),Buffer.from(data,'base64'));
}
const id=n=>String(n).padStart(3,'0')+'-0000001-0000001';
// Page-1 orders (1, 2, 6) are the page's own cards moved into rows; others are embedded.
const row=n=>`document.querySelector('[data-aos-order="${id(n)}"]')`;
const frame=n=>`${row(n)}.querySelector('iframe')`;
const nativeCard=n=>`${row(n)}.querySelector(':scope > .order-card')`;
const ownerDoc=n=>`(${frame(n)}?.contentDocument||document)`;
const cardEl=n=>`${ownerDoc(n)}.querySelector('[data-order-id="${id(n)}"]')`;
const rowCard=`(row=>{const f=row.querySelector('iframe');return f ? f.contentDocument.querySelector('[data-order-id="'+row.dataset.aosOrder+'"]') : row.querySelector(':scope > .order-card')})`;
const rowReady=`(row=>{const f=row.querySelector('iframe');return f ? f.style.visibility==='visible' : !!row.querySelector(':scope > .order-card')})`;
async function approach(n){
  await evaluate(`${row(n)}.scrollIntoView({block:'center'})`);
  await waitFor(`${rowReady}(${row(n)})`);
}
async function click(n,selector){
  await approach(n);
  const point=await evaluate(`(()=>{const frame=${frame(n)},target=${cardEl(n)}.querySelector(${JSON.stringify(selector)})||${ownerDoc(n)}.querySelector(${JSON.stringify(selector)});target.scrollIntoView({block:'nearest'});const a=frame ? frame.getBoundingClientRect() : {x:0,y:0},b=target.getBoundingClientRect();return {x:a.x+b.x+b.width/2,y:a.y+b.y+b.height/2}})()`);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
}
(async()=>{
  try{
    if(extensionDir){
      const installed=await send('Extensions.loadUnpacked',{path:extensionDir},null);
      assert.ok(installed.id,'Chrome must install the release package');
      console.log('Installed release package: '+JSON.parse(fs.readFileSync(path.join(extensionDir,'manifest.json'))).version);
    }
    const target=await send('Target.createTarget',{url:'about:blank'},null);
    session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true},null)).sessionId;
    await send('Page.enable');await send('Runtime.enable');
    const loadStarted=Date.now();
    await send('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false});
    await send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
    await send('Page.navigate',{url:'https://www.amazon.com/your-orders/orders?orderFilter=year-2026'});
    await waitFor(`document.readyState==='complete' && !!document.querySelector('.order-card')`);
    assert.equal(await evaluate(`typeof document.body.moveBefore`),'function','Chrome 133+ is required');
    if(!extensionDir){
    const {frameTree}=await send('Page.getFrameTree');
    const world=await send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'aos-tests'});
    for(const name of ['frame-view.js','content.js']){
      const result=await send('Runtime.evaluate',{contextId:world.executionContextId,expression:fs.readFileSync(path.join(__dirname,'..',name),'utf8')});
      if(result.exceptionDetails)throw new Error(result.exceptionDetails.text);
    }
    }
    if(performanceOrders){
      const firstScreenReady=`(()=>{const rows=[...document.querySelectorAll('#aos-sorted section')].filter(row=>{const r=row.getBoundingClientRect();return !row.hidden&&r.top<innerHeight&&r.bottom>0});return rows.length>0&&rows.every(${rowReady})})()`;
      await waitFor(firstScreenReady);
      const firstScreenReadyMs=Date.now()-loadStarted,requestsAtFirstScreen=requests.length;
      const settled=`(()=>{const rows=[...document.querySelectorAll('#aos-sorted section')];return rows.length>0&&rows.every(row=>{if(row.hidden)return true;const r=row.getBoundingClientRect();return ${rowReady}(row) || r.top>innerHeight+700||r.bottom < -700})})()`;
      await waitFor(`document.querySelectorAll('#aos-sorted section').length===${Math.min(30,performanceOrders)}`);
      await waitFor(settled);
      const startupRequests=requests.length;
      const startupNativeCards=await evaluate(`[...document.querySelectorAll('#aos-sorted section')].filter(${rowReady}).length`);
      const startupDiscovered=Math.min(30,performanceOrders);
      while(await evaluate(`document.querySelectorAll('#aos-sorted section').length`)<performanceOrders){
        const before=await evaluate(`document.querySelectorAll('#aos-sorted section').length`);
        await waitFor(`!document.querySelector('#aos-categories').shadowRoot.querySelector('button').disabled`);
        await evaluate(`document.querySelector('#aos-categories').shadowRoot.querySelector('button').click()`);
        await waitFor(`document.querySelectorAll('#aos-sorted section').length>${before}`);
      }
      await waitFor(settled);
      const requestsBeforeScrolling=requests.length,scrollStarted=Date.now();
      for(let n=1;n<=performanceOrders;n++)await approach(n);
      await waitFor(`[...document.querySelectorAll('#aos-sorted section')].filter(${rowReady}).length===${performanceOrders}`);
      const completionAfterScrollMs=Date.now()-scrollStarted,totalReadyMs=Date.now()-loadStarted;
      // Works for releases that embed page-1 cards (≤1.5.0) and ones that move them (1.6.0+).
      const embedded=await evaluate(`document.querySelectorAll('#aos-sorted section iframe').length`);
      if(!extensionDir || JSON.parse(fs.readFileSync(path.join(extensionDir,'manifest.json'))).version>='1.6.0')
        assert.equal(embedded,performanceOrders-Math.min(10,performanceOrders),'Page-1 cards are moved, not embedded');
      assert.equal(requests.length,embedded+Math.ceil(performanceOrders/10),'Each embedded order loads once, plus the history pages');
      const requestCount=requests.length;
      await new Promise(resolve=>setTimeout(resolve,250));
      assert.equal(requests.length,requestCount,'Settled fixtures must not keep requesting pages');
      assert.deepEqual(exceptions,[]);
      const report={synthetic:true,version:extensionDir?JSON.parse(fs.readFileSync(path.join(extensionDir,'manifest.json'))).version:'source',
        orders:performanceOrders,installed:!!extensionDir,responseDelayMs,firstScreenReadyMs,requestsAtFirstScreen,
        startupDiscovered,startupNativeCards,startupRequests,requestsBeforeScrolling,completionAfterScrollMs,totalReadyMs,totalRequests:requestCount,
        limits:'Identical intercepted fixture pages and fixed document response delay; omits real Amazon scripts/assets, bandwidth contention, and account behavior. First screen means all currently visible order rows have ready frames. Completion after scrolling includes the scripted traversal. Not live Amazon performance or a memory benchmark.'};
      if(process.env.AOS_PERF_OUTPUT)fs.writeFileSync(process.env.AOS_PERF_OUTPUT,JSON.stringify(report,null,2)+'\n');
      console.log(JSON.stringify(report,null,2));
      return;
    }
    await waitFor(`document.querySelectorAll('#aos-sorted section').length===6`);
    await new Promise(resolve=>setTimeout(resolve,200));
    assert.equal(await evaluate(`!!${frame(5)}`),false,'A distant order must not load before being approached');
    for(const n of [1,2,6])assert.equal(await evaluate(`!!${frame(n)}`),false,'Cards already on the page are not embedded again');
    assert.equal(await evaluate(`${nativeCard(1)}===document.querySelector('[data-order-id="${id(1)}"]')`),true,'The real page card sits in its sorted row');
    assert.ok(requests.length<6,'Startup omits the distant embedded document');
    for(let n=1;n<=5;n++)await approach(n);
    assert.equal(requests.length,6,'Page, two history pages, and one document per embedded matching card');
    assert.equal(await evaluate(`${row(6)}.getClientRects().length`),0,'Nonmatching rows occupy no space despite conflicting styles');
    assert.equal(await evaluate(`${row(6)}.contains(document.querySelector('[data-order-id="${id(6)}"]'))`),true,'Nonmatching native cards stay in their hidden row');
    for(const width of [960,1280]){
      await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});
      await waitForLayout();
    }
    if(artifactDir){
      await evaluate(`document.querySelector('header.chrome').textContent='Synthetic order history · Demonstration data, not a real Amazon account'`);
      await evaluate(`scrollTo(0,0)`);
      await capture('01-arriving');
    }
    await evaluate(`(()=>{const doc=${frame(3)}.contentDocument,img=doc.createElement('img');img.className='sizing-image';img.src='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="120" height="480"/>';doc.querySelector('[data-order-id="${id(3)}"]').append(img)})()`);
    await waitFor(`(()=>{const f=${frame(3)},img=f.contentDocument.querySelector('.sizing-image');return img.complete&&img.getBoundingClientRect().height===480&&img.getBoundingClientRect().bottom<=f.clientHeight})()`);
    const expandedHeight=await evaluate(`${frame(3)}.clientHeight`);
    await waitForLayout();
    await evaluate(`${frame(3)}.contentDocument.querySelector('.sizing-image').remove()`);
    await waitFor(`${frame(3)}.clientHeight<${expandedHeight}`);
    await waitForLayout();
    assert.equal(await evaluate(`[...document.querySelectorAll('#aos-sorted section:not([hidden]) > [hidden]')].every(el=>el.getClientRects().length===0)`),true,'Finished placeholders remain hidden');
    // Each embedded document preserves native IDs, attributes and scripts; only its target order is visible.
    for(const n of [3,4,5])assert.deepEqual(await evaluate(`(()=>{const doc=${frame(n)}.contentDocument;return [...doc.querySelectorAll('.order-card')].filter(x=>x.getClientRects().length).map(x=>x.dataset.orderId)})()`),[id(n)]);
    // A moved page card keeps the page's own delegated handlers and menus.
    await click(1,'.inline');
    assert.equal(await evaluate(`${cardEl(1)}.querySelector('.inline').dataset.clicked`),'1');
    await click(1,'.invoice');
    await waitFor(`getComputedStyle(document.querySelector('#portal')).display!=='none'`);
    if(artifactDir)await evaluate(`${row(1)}.scrollIntoView({block:'start'})`);
    await capture('02-native-menu');
    assert.equal(await evaluate(`window.actions.filter(x=>x.type==='invoice'&&x.trusted).length`),1);
    await click(1,'.close-menu');
    // Embedded cards keep their document's menus and dialogs.
    await click(3,'.invoice');
    await waitFor(`getComputedStyle(${frame(3)}.contentDocument.querySelector('#portal')).display!=='none'`);
    assert.equal(await evaluate(`${frame(3)}.contentWindow.actions.filter(x=>x.type==='invoice'&&x.trusted).length`),1);
    await click(3,'.close-menu');
    await click(3,'.dialog-button');
    await waitFor(`${frame(3)}.contentDocument.querySelector('dialog')?.open && parseFloat(${frame(3)}.style.height)>=innerHeight`);
    await click(3,'.close-dialog');
    await waitFor(`!${frame(3)}.contentDocument.querySelector('dialog').open`);
    // A native input and form keep state; focus inside a moved card delays reordering.
    await click(1,'input[name=note]');await send('Input.insertText',{text:'keep this note'});
    await evaluate(`window.savedCard=${cardEl(1)};window.oldOrder=[...document.querySelectorAll('#aos-sorted section')].map(x=>x.dataset.aosOrder);savedCard.querySelector('.shipment-status').textContent='Arriving today'`);
    await new Promise(resolve=>setTimeout(resolve,300));
    assert.equal(await evaluate(`JSON.stringify(window.oldOrder)===JSON.stringify([...document.querySelectorAll('#aos-sorted section')].map(x=>x.dataset.aosOrder))`),true);
    // Tab moves from the input to the native submit button; Enter submits once.
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await waitFor(`savedCard.querySelector('output').textContent==='keep this note'`);
    assert.equal(await evaluate(`window.actions.filter(x=>x.type==='submit').length`),1);
    await evaluate(`document.activeElement.blur()`);
    await waitFor(`document.querySelector('#aos-sorted section').dataset.aosOrder==='${id(1)}'`);
    assert.equal(await evaluate(`${nativeCard(1)}===savedCard`),true);
    await click(3,'input[name=note]');await send('Input.insertText',{text:'frame note'});
    await evaluate(`window.savedDoc=${frame(3)}.contentDocument;window.savedIdentity=${frame(3)}.contentWindow.fixtureIdentity;savedDoc.activeElement.blur()`);
    const before=requests.length;
    for(const value of ['returns','arriving']){
      await evaluate(`(()=>{const select=document.querySelector('#aos-categories').shadowRoot.querySelector('select');select.value='${value}';select.dispatchEvent(new Event('change'))})()`);
      if(value==='returns')assert.equal(await evaluate(`[...document.querySelectorAll('#aos-sorted section')].every(el=>el.getClientRects().length===0)`),true);
      if(value==='returns'){await evaluate(`scrollTo(0,0)`);await capture('03-filter');}
    }
    for(const value of ['original','arrival']){
      await evaluate(`(()=>{const select=document.querySelector('#aos-categories').shadowRoot.querySelector('#aos-sort');select.value='${value}';select.dispatchEvent(new Event('change'))})()`);
      if(value==='original')assert.equal(await evaluate(`!document.querySelector('#aos-sorted').contains(savedCard) && savedCard.getClientRects().length>0`),true,'Original order returns page cards to their own slots');
    }
    assert.equal(await evaluate(`${nativeCard(1)}===savedCard && savedCard.querySelector('input').value==='keep this note'`),true);
    assert.equal(await evaluate(`${frame(3)}.contentDocument===savedDoc && ${frame(3)}.contentWindow.fixtureIdentity===savedIdentity && savedDoc.querySelector('[data-order-id="${id(3)}"] input').value==='frame note'`),true);
    assert.equal(requests.length,before,'Ready cards must not reload');
    const targets=n=>evaluate(`(()=>{const card=${cardEl(n)};return ['.details','.product','.hash','.download'].map(s=>card.querySelector(s).getAttribute('target'))})()`);
    assert.deepEqual(await targets(3),['_top','_blank',null,null],'Embedded links navigate the top page');
    assert.deepEqual(await targets(1),[null,'_blank',null,null],'Page cards keep their own link attributes');
    await evaluate(`document.querySelectorAll('#aos-sorted section').forEach(row=>{const card=${rowCard}(row);if(!card)return;const heading=card.querySelector('.shipment-status');heading.dataset.previous=heading.textContent;heading.textContent='Delivered today'})`);
    await waitFor(`document.querySelector('#aos-categories').shadowRoot.querySelector('span').textContent==='No arriving orders found in discovered pages.'`);
    assert.equal(await evaluate(`[...document.querySelectorAll('#aos-sorted section')].every(el=>el.getClientRects().length===0)`),true);
    await evaluate(`document.querySelectorAll('#aos-sorted section').forEach(row=>{const card=${rowCard}(row);card?.querySelectorAll('[data-previous]').forEach(el=>el.textContent=el.dataset.previous)})`);
    await waitFor(`${nativeCard(1)}.getClientRects().length>0`);
    await click(1,'.details');await waitFor(`location.pathname==='/fixture/details'`);
    assert.deepEqual(exceptions,[]);
    console.log('PASS: page cards moved in place and embedded cards: native handlers, menus, dialogs, keyboard/form interaction, retained state, global sorting, filtering, navigation, and deferred loading as rows approach the viewport.');
  }catch(error){console.error('Browser checks did not complete: '+error.message);process.exitCode=1}
  finally{
    browser.kill('SIGTERM');
    await new Promise(resolve=>{if(browser.exitCode!==null||browser.signalCode)resolve();else{browser.once('exit',resolve);setTimeout(()=>{browser.kill('SIGKILL');resolve()},2000).unref()}});
    if(process.exitCode && stderr)console.error(stderr);
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
})();
