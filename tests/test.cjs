// Dependency-free logic/integration tests. Fake DOM does not verify rendering or live Amazon.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname, '../content.js'), 'utf8');
const origin = 'https://www.amazon.com';
function helpers() {
  assert.ok(source.includes('  const initial = cards(document);'),
    'tests/test.cjs exposes helpers by patching "const initial = cards(document);" in content.js; update both together.');
  const context = {window:{}, document:{getElementById:()=>null}, location:{origin}, URL};
  context.window.top = context.window;
  // Expose the actual implementation's helpers before its DOM entry point.
  vm.runInNewContext(source.replace('  const initial = cards(document);',
    '  window.helpers = {cards,orderId,safeNext,pageKey,categories,arrivalDate}; return; const initial = cards(document);'), context);
  return context.window.helpers;
}
const h = helpers();
const linkDoc = href => ({querySelector:()=>href ? {getAttribute:()=>href} : null});
function style() {
  const properties = new Map();
  return {
    getPropertyValue:name=>properties.get(name)?.value || '',
    getPropertyPriority:name=>properties.get(name)?.priority || '',
    setProperty(name,value,priority=''){properties.set(name,{value,priority})},
    removeProperty(name){properties.delete(name)}
  };
}
function node(tag='div') {
  return {tagName:tag.toUpperCase(),style:style(),children:[],attributes:[],dataset:{},isConnected:true,
    closest:()=>null,
    getAttribute(name){return this.attributes.find(attr=>attr.name===name)?.value ?? null},
    addEventListener(name,fn){(this.listeners ||= {})[name]=fn},
    setAttribute(name,value){this.removeAttribute(name);this.attributes.push({name,value})},
    removeAttribute(name){this.attributes=this.attributes.filter(attr=>attr.name!==name)},
    contains(target){for(let n=target;n;n=n.parentElement)if(n===this)return true;return false},
    append(...children){for(const child of children)this.insertBefore(child,null)},
    replaceChildren(...children){for(const child of [...this.children])child.remove();this.append(...children)},
    insertBefore(child,before){
      child.remove?.();
      const index=before ? this.children.indexOf(before) : this.children.length;
      assert.ok(index>=0,'insertBefore reference must be a child');
      this.children.splice(index,0,child);child.parentElement=this;child.isConnected=true;
    },
    remove(){const siblings=this.parentElement?.children;if(siblings){const i=siblings.indexOf(this);if(i>=0)siblings.splice(i,1)}this.parentElement=null;this.isConnected=false},
    moveBefore(child,before){const index=child.parentElement.children.indexOf(child);child.parentElement.children.splice(index,1);const at=before?this.children.indexOf(before):this.children.length;this.children.splice(at,0,child);child.parentElement=this;this.moves=(this.moves||0)+1},
    before(){},scrollIntoView(){this.scrolled=true},
    querySelectorAll:()=>[]
  };
}
const card = (id, text='', links=[]) => ({...node(),getAttribute:()=>id,textContent:text,
  querySelectorAll:s=>s === 'a[href]' ? links.map(href=>({href})) : [],
  cloneCount:0,cloneNode(){this.cloneCount++;return {...node(),orderId:id}},
  parentElement:{closest:()=>null}});
test('manifest is MV3, limited to US Amazon orders, top frame only, no broad privileges',()=>{
  const manifest = JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'../manifest.json')));
  assert.equal(manifest.manifest_version,3);
  assert.equal(manifest.content_scripts[0].all_frames,false);
  assert.equal(manifest.permissions,undefined);
  assert.ok(manifest.content_scripts[0].matches.every(x=>x.startsWith(origin+'/')));
});
test('identifies explicit, linked, and printed order IDs',()=>{
  assert.equal(h.orderId(card('123-1234567-1234567')),'123-1234567-1234567');
  assert.equal(h.orderId(card(null,'', [origin+'/gp/your-account/order-details?orderID=111-1111111-1111111'])),'111-1111111-1111111');
  assert.equal(h.orderId(card(null,'Order # 222-2222222-2222222')),'222-2222222-2222222');
  assert.equal(h.orderId(card(null,'No orders')),null);
  assert.equal(h.orderId(card(null,'', [origin+'/details?orderId=111-1111111-1111111'])),'111-1111111-1111111');
  assert.equal(h.orderId(card(null,'', [origin+'/details?orderID=primary&orderId=secondary'])),'primary');
  assert.equal(h.orderId(card(null,'', ['https://[', origin+'/details?orderId=111%2D1111111%2D1111111'])),'111-1111111-1111111');
  assert.equal(h.orderId(card(null,'Order # 222-2222222-2222222', ['https://[', origin+'/details'])),'222-2222222-2222222');
});
test('ignores nested card wrappers and unidentifiable cards',()=>{
  const outer = card('a'), inner = card('a'), invalid = card(null);
  inner.parentElement.closest=()=>outer;
  assert.equal(h.cards({querySelectorAll:()=>[outer,inner,invalid]}).length,1);
});
test('follows actual next link and preserves time filter',()=>{
  const base = origin+'/your-orders/orders?orderFilter=year-2026';
  assert.equal(h.safeNext(linkDoc('/your-orders/orders?orderFilter=year-2026&startIndex=10'),base),base+'&startIndex=10');
  assert.equal(h.safeNext(linkDoc('/your-orders/orders?orderFilter=year-2025&startIndex=10'),base),null);
  assert.equal(h.safeNext(linkDoc(null),base),null);
});
test('rejects off-origin and non-history destinations',()=>{
  const base=origin+'/your-orders/orders';
  for(const url of ['https://evil.example/your-orders/orders','/ap/signin','javascript:alert(1)','https://www.amazon.com.evil.example/your-orders/orders']) {
    assert.equal(h.safeNext(linkDoc(url),base),null);
  }
});
test('does not cross active search / order-type filters',()=>{
  for (const key of ['orderFilter','digitalOrders','unifiedOrders','search','orderSearchText']) {
    const base=origin+'/your-orders/orders?'+key+'=active';
    assert.equal(h.safeNext(linkDoc('/your-orders/orders?startIndex=10'),base),null);
  }
});
test('canonical page keys collapse referral and parameter ordering loops',()=>{
  const a=origin+'/your-orders/orders/ref=ppx_yo_dt_b_pagination_2?startIndex=10&orderFilter=year-2026&ref_=a#x';
  const b=origin+'/your-orders/orders?orderFilter=year-2026&startIndex=10';
  assert.equal(h.pageKey(a),h.pageKey(b));
  assert.notEqual(h.pageKey(b),h.pageKey(b.replace('10','20')));
});
// Full loader harness: run unchanged source with deterministic DOM/frame/observer stand-ins.
// nativeInitial: initial cards belong to the top document (as on Amazon) and are moved,
// not embedded. Off by default so frame-loading tests can use initial cards as subjects.
function harness(pages, {visible=true, path='/your-orders/orders', hasNext=true, selectedCategory='all', selectedSort='original', initialHeading='', initialIds=['001-0000001-0000001'], nativeInitial=false}={}) {
  const elements={}, requests=[], requestTimes=[], status={textContent:''}, buttons=[{},{}], fallback={};
  const mutations=[], events={}, windowEvents=[], timers=[];
  const frames=[]; const sortSelect={}, categorySelect={}, categoryStatus={}, loadMore={}; let intersection; let clock=10000;
  const initialCards=initialIds.map(id=>card(id));
  const initialContainer=node('main');initialContainer.append(...initialCards);
  if(initialHeading)initialCards[0].querySelectorAll=()=>[{textContent:initialHeading}];
  const base=origin+path+'?orderFilter=year-2026';
  const next=n=>base+'&startIndex='+n;
  function element(tag) {
    const el=node(tag);
    return Object.assign(el, {
      after(child){elements[child.id]=child},
      append(...children){
        for(const c of children){
          this.insertBefore(c,null);
          if(c.tagName==='IFRAME' && c.src){
            requests.push(c.src); requestTimes.push(clock); frames.push(c);
            const page=pages.shift(); c.contentDocument=page?.doc;
            const href=page?.redirect || c.src;
            c.contentWindow={location:{pathname:new URL(href).pathname,href},ResizeObserver:class{observe(){} disconnect(){}},requestAnimationFrame:fn=>{fn();return 1},cancelAnimationFrame(){}};
            if(!page?.defer)queueMicrotask(()=>page?.error ? c.onerror?.() : c.onload?.());
          }
        }
      },
      getBoundingClientRect:()=>({top:visible?0:99999,bottom:visible?200:100199,height:200}),
      attachShadow(){const categories=this.id==='aos-categories';return {set innerHTML(v){},querySelector:s=>categories?({select:categorySelect,'#aos-sort':sortSelect,span:categoryStatus,button:loadMore}[s]):s==='span'?status:fallback,querySelectorAll:()=>buttons}}
    });
  }
  function doc(ids, following) {
    const body=element('body'), head=element('head');
    const items=ids.map(id=>{const c=card(id);body.append(c);return c});
    return {body,head,forms:[],createElement:element,querySelectorAll:()=>items,querySelector:()=>following?{getAttribute:()=>next(following)}:null};
  }
  for(const page of pages) page.doc=doc(page.ids,page.next);
  const pagination={closest:()=>({before(){}})};
  const document={visibilityState:'visible',getElementById:()=>null,
    querySelectorAll:s=>s.includes('.order-card')?initialCards:[],createComment:text=>Object.assign(node('#comment'),{text}),querySelector:s=>s.includes('.a-pagination')&&s.includes('a[href]')?(hasNext?{getAttribute:()=>next(10)}:null):pagination,
    createElement:element,addEventListener(name,fn){events[name]=fn},removeEventListener(name){delete events[name]}};
  if(nativeInitial)initialCards.forEach(c=>{c.ownerDocument=document});
  const window={AOSFrameView:{mount(frame,items,onChange,locate){frame.mountedCards=items;frame.update=onChange;frame.locate=locate;return {refresh(){},interacting:()=>!!frame.interacting,dispose(){frame.viewDisposed=true}}},navigation(doc){doc.navigationPrepared=true}},addEventListener(name,fn){windowEvents[name]=fn},removeEventListener(name){delete windowEvents[name]},requestAnimationFrame:fn=>{fn();return 1},cancelAnimationFrame(){}};window.top=window;
  const context={window,document,location:{origin,href:base},URL,innerHeight:900,
    Date:class extends Date {constructor(...args){super(...(args.length ? args : [2026,9,19]))}static now(){return clock}},
    setInterval(){return {}},clearInterval(){},
    setTimeout(fn,ms){const timer={fn,at:clock+ms};timers.push(timer);return timer},
    clearTimeout(timer){const i=timers.indexOf(timer);if(i>=0)timers.splice(i,1)},
    MutationObserver:class{constructor(fn){this.targets=[];this.callback=(records=this.targets.map(({target})=>({target})))=>fn(records);mutations.push(this)} observe(target,options){this.targets.push({target,options})} disconnect(){this.disconnected=true}},
    IntersectionObserver:class{constructor(fn){intersection=fn} observe(){} disconnect(){}}};
  vm.runInNewContext(source,context);
  if(selectedSort){sortSelect.value=selectedSort;sortSelect.onchange()}
  // Pagination scenarios explicitly exercise All orders; null retains the product default.
  if (selectedCategory) { categorySelect.value=selectedCategory; categorySelect.onchange(); }
  async function flush(){for(let i=0;i<8;i++)await Promise.resolve()}
  async function tick(){timers.sort((a,b)=>a.at-b.at);const timer=timers.shift();if(timer){clock=timer.at;timer.fn()}await flush()}
  return {initialContainer,elements,requests,requestTimes,status,buttons,frames,fallback,sortSelect,categorySelect,categoryStatus,loadMore,initialCards,mutations,events,windowEvents,timers,tick,
    async ready(){
      await flush();
      for(let i=0;i<100;i++){
        if(!timers.some(timer=>timer.at<=clock))return;
        await tick();
      }
      assert.fail('Scheduler did not settle');
    },
    trigger:()=>intersection(),document,context};
}
test('loader appends unique orders, follows next, stops at end without extra requests',async()=>{
  const app=harness([{ids:['001-0000001-0000001','002-0000002-0000002'],next:20}, {ids:['003-0000003-0000003'],next:null}]);
  await app.tick();await app.tick();await app.tick();
  assert.equal(app.requests.length,2);
  assert.match(app.status.textContent,/3 orders discovered.*End/);
  assert.equal(app.frames.filter(f=>f.isConnected).length,2);
});
test('repeat-only response stops without automatic retry',async()=>{
  const app=harness([{ids:['001-0000001-0000001'],next:20}]);
  await app.tick();app.trigger();await app.tick();
  assert.equal(app.requests.length,1);
  assert.match(app.status.textContent,/repeated orders/);
});
test('unrecognized response offers manual retry and fallback',async()=>{
  const app=harness([{ids:[],next:null}]);
  await app.tick();await app.tick();
  assert.equal(app.requests.length,1);
  assert.equal(app.buttons[1].hidden,false);
  assert.match(app.status.textContent,/No recognizable orders/);
  assert.ok(app.fallback.href.includes('startIndex=10'));
});
test('offscreen does not request; pause and hidden tab prevent requests',async()=>{
  const off=harness([], {visible:false});await off.tick();assert.equal(off.requests.length,0);
  const paused=harness([]);paused.buttons[0].onclick();await paused.tick();assert.equal(paused.requests.length,0);
  const hidden=harness([]);hidden.document.visibilityState='hidden';await hidden.tick();
  // A timer already scheduled before visibility changed must also check visibility in load().
  assert.equal(hidden.requests.length,0);
});
test('repeated page URL stops pagination loops',async()=>{
  const app=harness([{ids:['002-0000002-0000002'],next:10}]);
  await app.tick();await app.tick();await app.tick();
  assert.equal(app.requests.length,1);assert.match(app.status.textContent,/repeated a page/);
});
test('URL change cancels loading before next request',async()=>{
  const app=harness([]);app.context.location.href+='&orderSearchText=x';await app.tick();
  assert.equal(app.requests.length,0);assert.match(app.status.textContent,/filter or page changed/);
});

 test('observed gp/css history path is injected and loads subsequent pages', async () => {
  const manifest = JSON.parse(fs.readFileSync(require('node:path').join(__dirname, '../manifest.json')));
  assert.ok(manifest.content_scripts[0].matches.includes(origin+'/gp/css/order-history*'));
  const base = origin+'/gp/css/order-history?ref_=nav_orders';
  assert.equal(h.safeNext(linkDoc('/gp/css/order-history?startIndex=10'),base),origin+'/gp/css/order-history?startIndex=10');
  const app = harness([{ids:['002-0000002-0000002'],next:null}], {path:'/gp/css/order-history'});
  await app.tick();
  assert.equal(app.requests.length,1);
  assert.match(app.requests[0], /gp\/css\/order-history/);
  assert.match(app.status.textContent, /2 orders discovered.*End/);
});

test('categories use status headings, support mixed shipments and ignore action labels', () => {
  const classify = texts => [...h.categories({querySelectorAll:()=>texts.map(textContent=>({textContent}))})].sort();
  assert.deepEqual(classify(['Arriving tomorrow', 'Delivered October 12']), ['arriving','delivered']);
  assert.deepEqual(classify(['Now arriving today 2 PM - 5 PM\n']), ['arriving']);
  assert.deepEqual(classify(['Now arriving tomorrow', 'Delivered October 12']), ['arriving','delivered']);
  assert.deepEqual(classify(['Cancelled', 'Return received', 'Refund issued']), ['canceled','returns']);
  assert.deepEqual(classify(['Return or replace items', 'Buy again', 'Delivered to carrier']), []);
  assert.deepEqual(classify(['Product named Arriving Tomorrow']), []);
});
test('category filters do not automatically crawl history; manual next page remains available', async () => {
  const app = harness([{ids:['002-0000002-0000002'],next:20}]);
  app.categorySelect.value = 'returns'; app.categorySelect.onchange();
  await app.tick(); assert.equal(app.requests.length,0);
  assert.match(app.categoryStatus.textContent,/0 of 1/);
  app.loadMore.onclick(); await app.tick();
  assert.equal(app.requests.length,1);
  assert.equal(app.frames[0].hidden,true);
  await app.tick(); assert.equal(app.requests.length,1);
  app.categorySelect.value='all'; app.categorySelect.onchange();
  assert.equal(app.frames[0].hidden,false);
  assert.match(app.categoryStatus.textContent,/2 of 2/);
});

test('single-page histories still have working category controls', async () => {
  const app = harness([], {hasNext:false});
  assert.equal(app.loadMore.hidden,true);
  app.categorySelect.value='other'; app.categorySelect.onchange();
  assert.match(app.categoryStatus.textContent,/1 of 1/);
  await app.tick(); assert.equal(app.requests.length,0);
});

test('additional status phrases classify without treating actions or negative statuses as completed', () => {
  const cases = {
    arriving: ['Still arriving today', 'Arriving late', 'Now expected Friday',
      'Your package is on the way', 'Your order has shipped', 'In transit',
      'Delivery date pending', 'Delivery scheduled for tomorrow', 'Delivery rescheduled',
      'Delayed, not yet shipped', 'Delivery attempted', 'Attempted delivery',
      'Not yet delivered', 'Preparing for shipment'],
    delivered: ['Your package was delivered yesterday', 'Your order has been delivered',
      'Delivered to a safe place', 'Delivered to front door'],
    canceled: ['Canceled', 'Cancelled', 'Your order was cancelled', 'Cancellation confirmed'],
    returns: ['Return started', 'Return requested', 'Return in progress', 'Return complete',
      'Return completed', 'Return on the way', 'Returned', 'Refund pending',
      'Refund processing', 'Refund has been issued', 'Replacement ordered'],
    other: ['Return or replace items', 'Return window closed', 'Return eligible until Friday',
      'Delivered to the carrier', 'Cancellation requested', 'Cancel items',
      'Refund not issued', 'Undeliverable', 'Buy it again']
  };
  for (const [group, phrases] of Object.entries(cases)) {
    for (const textContent of phrases) {
      const actual = [...h.categories({querySelectorAll:()=>[{textContent}]})];
      assert.deepEqual(actual, group === 'other' ? [] : [group], textContent);
    }
  }
});

test('Arriving Wednesday is recognized and delayed status updates refresh active categories', async () => {
  const app = harness([], {hasNext:false});
  let heading = '';
  app.initialCards[0].querySelectorAll = selector => selector === 'a[href]' ? [] : [{textContent:heading}];
  app.categorySelect.value='arriving'; app.categorySelect.onchange();
  assert.match(app.categoryStatus.textContent,/No arriving orders found in discovered pages/);
  heading='Arriving Wednesday';
  app.mutations[0].callback(); app.mutations[0].callback();
  await Promise.resolve();
  assert.match(app.categoryStatus.textContent,/1 of 1/);
  assert.ok(app.mutations[0].targets[0].options.attributeFilter.includes('class'));
  assert.ok(!app.mutations[0].targets[0].options.attributeFilter.includes('style'));
  heading='Delivered Wednesday'; app.mutations[0].callback(); await Promise.resolve();
  assert.match(app.categoryStatus.textContent,/No arriving orders found in discovered pages/);
  assert.equal(app.requests.length,0);
});
test('appended pages also refresh categories when shipment headings change', async () => {
  const app = harness([{ids:['002-0000002-0000002'],next:null}]);
  await app.tick();
  app.categorySelect.value='arriving'; app.categorySelect.onchange();
  assert.equal(app.frames[0].hidden,true);
  const appendedCard = app.mutations[1].targets[0].target;
  appendedCard.querySelectorAll = () => [{textContent:'Arriving Wednesday'}];
  app.mutations[1].callback(); await Promise.resolve();
  assert.equal(app.frames[0].hidden,false);
  assert.match(app.categoryStatus.textContent,/1 of 2/);
  assert.equal(app.requests.length,1);
});

test('default Arriving preloads only two additional pages even when below viewport', async () => {
  const app = harness([
    {ids:['002-0000002-0000002'],next:20},
    {ids:['003-0000003-0000003'],next:30}
  ], {selectedCategory:null,visible:false});
  assert.equal(app.categorySelect.value,'arriving');
  await app.tick(); await app.tick(); await app.tick();
  assert.equal(app.requests.length,2);
  assert.match(app.requests[0], /startIndex=10/);
  assert.match(app.requests[1], /startIndex=20/);
  assert.match(app.categoryStatus.textContent,/No arriving orders found in discovered pages/);
  assert.equal(app.loadMore.hidden,false);
});
test('default preload respects pause, hidden tabs, category changes, and end of history', async () => {
  const paused = harness([], {selectedCategory:null});
  paused.buttons[0].onclick(); await paused.tick(); assert.equal(paused.requests.length,0);
  const hidden = harness([], {selectedCategory:null});
  hidden.document.visibilityState='hidden'; await hidden.tick(); assert.equal(hidden.requests.length,0);
  const changed = harness([], {selectedCategory:null});
  changed.categorySelect.value='delivered'; changed.categorySelect.onchange();
  await changed.tick(); assert.equal(changed.requests.length,0);
  const end = harness([{ids:['002-0000002-0000002'],next:null}], {selectedCategory:null});
  await end.tick(); await end.tick(); assert.equal(end.requests.length,1);
  assert.match(end.status.textContent,/End of/);
});


test('arrival estimates sort today, tomorrow, weekdays, month dates and unknown statuses', () => {
  const now = new Date(2026, 9, 19); // Monday, local calendar.
  const estimate = (...texts) => h.arrivalDate({querySelectorAll:()=>texts.map(textContent=>({textContent}))}, now);
  assert.equal(estimate('Now arriving today 2 PM - 5 PM'), 0);
  assert.equal(estimate('Out for delivery'), 0);
  assert.equal(estimate('Still arriving tomorrow'), 1);
  assert.equal(estimate('Arriving Wednesday'), 2);
  assert.equal(estimate('Arriving October 23'), 4);
  assert.equal(estimate('Now expected Oct. 23, 2026'), 4);
  assert.equal(estimate('Arriving October 23 - October 25'), 4);
  assert.equal(estimate('Arriving October 23', 'Arriving tomorrow'), 1);
  for (const text of ['Delivered October 18','Delivery date pending','Arriving late','Product named Arriving tomorrow','Arriving February 30']) {
    assert.equal(estimate(text), Infinity, text);
  }
  const c = {querySelectorAll:()=>[{textContent:'Arriving January 2'}]};
  assert.equal(h.arrivalDate(c, new Date(2026,11,30)), 3);
});
test('arrival sort can be toggled across loaded frames without moving native cards', async () => {
  const app = harness([{ids:['002-0000002-0000002'],next:null}]);
  await app.tick();
  app.sortSelect.value='arrival'; app.sortSelect.onchange();
  assert.equal(app.frames[0].hidden,true);
  assert.match(app.categoryStatus.textContent,/2 of 2/);
  app.sortSelect.value='original'; app.sortSelect.onchange();
  assert.equal(app.frames[0].hidden,false);
  assert.equal(app.requests.length,1);
});

test('sorted rows interleave initial and appended pages and refresh changed estimates', async () => {
  const app = harness([{ids:['002-0000002-0000002','003-0000003-0000003'],next:null}]);
  await app.tick();
  const initial = app.initialCards[0];
  const [second,third] = app.mutations[1].targets.map(x=>x.target);
  initial.querySelectorAll = () => [{textContent:'Arriving tomorrow'}];
  second.querySelectorAll = () => [{textContent:'Delivery date pending'}];
  third.querySelectorAll = () => [{textContent:'Arriving today'}];
  app.sortSelect.value='arrival'; app.sortSelect.onchange();
  const ids = () => app.elements['aos-sorted'].children.map(row=>row.dataset.aosOrder);
  assert.deepEqual(ids(), ['003-0000003-0000003','001-0000001-0000001','002-0000002-0000002']);
  third.querySelectorAll = () => [{textContent:'Arriving tomorrow'}];
  app.mutations[1].callback(); await Promise.resolve();
  assert.deepEqual(ids(), ['001-0000001-0000001','003-0000003-0000003','002-0000002-0000002']);
});

test('Retry reattempts a failed manual load in a filtered category at the request interval', async () => {
  const app=harness([{ids:[],next:20},{ids:['002-0000002-0000002'],next:20}],{selectedCategory:'arriving'});
  app.loadMore.onclick(); await app.tick();
  assert.equal(app.buttons[1].hidden,false);
  app.buttons[1].onclick(); await app.tick();
  assert.equal(app.requests.length,2);
  assert.equal(app.requests[0],app.requests[1]);
  assert.ok(app.requestTimes[1]-app.requestTimes[0]>=1800);
  await app.tick(); assert.equal(app.requests.length,2);
});
test('filtered and sorted frame visibility overrides inline display and restores it', async () => {
  const app=harness([{ids:['002-0000002-0000002'],next:null}]);
  await app.tick();
  const frame=app.frames[0];
  app.categorySelect.value='arriving'; app.categorySelect.onchange();
  assert.equal(frame.style.getPropertyValue('display'),'none');
  assert.equal(frame.style.getPropertyPriority('display'),'important');
  app.categorySelect.value='all'; app.categorySelect.onchange();
  assert.equal(frame.style.getPropertyValue('display'),'block');
  app.sortSelect.value='arrival'; app.sortSelect.onchange();
  assert.equal(frame.style.getPropertyValue('display'),'none');
  app.sortSelect.value='original'; app.sortSelect.onchange();
  assert.equal(frame.style.getPropertyValue('display'),'block');
});
test('navigation promptly cancels an in-flight load and its timeout', async () => {
  const app=harness([{ids:['002-0000002-0000002'],next:20,defer:true}]);
  const loading=app.tick();
  assert.equal(app.requests.length,1);
  app.context.location.href=origin+'/your-orders/orders?orderFilter=months-3';app.windowEvents.popstate({type:'popstate'});
  await loading;
  assert.equal(app.frames[0].isConnected,false);
  assert.equal(app.timers.length,0);
  assert.ok(app.mutations.every(observer=>observer.disconnected));
  assert.match(app.status.textContent,/filter or page changed/);
  assert.equal(app.fallback.hidden,true);
});
test('timeout removes a failed frame and Retry can load the same page', async () => {
  const app=harness([{ids:['002-0000002-0000002'],next:null,defer:true},{ids:['002-0000002-0000002'],next:null}]);
  const loading=app.tick(); await app.tick(); await loading;
  assert.match(app.status.textContent,/timed out/);
  assert.equal(app.frames[0].isConnected,false);
  assert.equal(app.frames[0].onload,null);
  app.buttons[1].onclick(); await app.tick();
  assert.equal(app.requests.length,2);
  assert.match(app.status.textContent,/2 orders discovered.*End/);
});
test('a redirect to another time filter is rejected before importing its orders', async () => {
  const app=harness([{ids:['002-0000002-0000002'],next:null,redirect:origin+'/your-orders/orders?orderFilter=year-2025'}]);
  await app.tick();
  assert.match(app.status.textContent,/changed the filter/);
  assert.equal(app.frames[0].isConnected,false);
  assert.match(app.categoryStatus.textContent,/1 of 1/);
});
test('malformed next URLs are ignored without crashing the extension', () => {
  assert.equal(h.safeNext(linkDoc('https://['),origin+'/your-orders/orders'),null);
});
test('shipping dates, prior estimates and year boundaries do not misorder arrivals', () => {
  const estimate=(text,now=new Date(2026,9,19))=>h.arrivalDate({querySelectorAll:()=>[{textContent:text}]},now);
  assert.equal(estimate('Shipped October 18'),Infinity);
  assert.equal(estimate('Delivery attempted today'),Infinity);
  assert.equal(estimate('Shipped October 18. Arriving October 22'),3);
  assert.equal(estimate('Your package is out for delivery'),0);
  assert.equal(estimate('Arriving tomorrow. Previously expected today'),1);
  assert.equal(estimate('Arriving December 31',new Date(2027,0,2)),-2);
  assert.equal(estimate('Arriving January 2',new Date(2026,10,30)),33);
  assert.equal(estimate('Arriving October 18'),-1);
  assert.equal(estimate('Arriving January 2, 2026',new Date(2026,11,30)),-362);
});

test('manual requests survive viewport and visibility scheduling while retaining rate limits', async () => {
  const app=harness([{ids:['002-0000002-0000002'],next:20},{ids:['003-0000003-0000003'],next:null}],{selectedCategory:'arriving',visible:false});
  app.loadMore.onclick(); await app.tick();
  app.loadMore.onclick(); app.trigger();
  app.document.visibilityState='hidden'; app.events.visibilitychange();
  await app.tick(); assert.equal(app.requests.length,1);
  app.document.visibilityState='visible'; app.events.visibilitychange();
  await app.tick(); assert.equal(app.requests.length,2);
  assert.ok(app.requestTimes[1]-app.requestTimes[0]>=1800);
});
test('changing categories cancels a queued manual request', async () => {
  const app=harness([{ids:['002-0000002-0000002'],next:20}],{selectedCategory:'arriving'});
  app.loadMore.onclick();
  app.categorySelect.value='returns'; app.categorySelect.onchange();
  await app.tick(); assert.equal(app.requests.length,0);
});
test('routine status refreshes make zero new clones of unchanged cards', () => {
  const app=harness([],{selectedSort:null,selectedCategory:null,initialHeading:'Arriving today'});
  const before=app.initialCards[0].cloneCount;
  for(let i=0;i<5;i++){app.buttons[0].onclick();app.buttons[0].onclick()}
  assert.equal(app.initialCards[0].cloneCount-before,0);
});

test('native order frames load even after discovery reaches the last page', async () => {
  const app=harness([{ids:['001-0000001-0000001'],next:null}],{hasNext:false,selectedSort:null,initialHeading:'Arriving today'});
  await app.tick();
  const frame=app.frames[0], row=app.elements['aos-sorted'].children[0];
  assert.equal(app.requests.length,1);
  assert.equal(frame.parentElement,row);
  assert.equal(frame.mountedCards[0].getAttribute('data-order-id'),'001-0000001-0000001');
  assert.equal(row.children[0].hidden,true);
  assert.equal(app.sortSelect.value,'arrival');
  assert.equal(app.initialCards[0].cloneCount,0);
});
test('visible native cards start before discovery without a shared delay', async () => {
  const app=harness([
    {ids:['001-0000001-0000001'],next:10},
    {ids:['002-0000002-0000002'],next:null},
    {ids:['002-0000002-0000002'],next:null}
  ],{selectedSort:null,selectedCategory:null,initialHeading:'Arriving today'});
  await app.tick();
  assert.ok(!app.requests[0].includes('startIndex'));
  await app.tick();
  assert.ok(app.requests[1].includes('startIndex=10'));
  app.categorySelect.value='all';app.categorySelect.onchange();await app.tick();
  assert.equal(app.requests.length,3);
  assert.equal(app.requestTimes[1],app.requestTimes[0]);
  assert.equal(app.requestTimes[2],app.requestTimes[0]);
});
test('distant native frames wait until their rows approach the viewport', async () => {
  const app=harness([{ids:['001-0000001-0000001'],next:null}],{hasNext:false,selectedSort:null,visible:false,initialHeading:'Arriving today'});
  const row=app.elements['aos-sorted'].children[0];
  await app.ready();assert.equal(app.requests.length,0);
  assert.match(app.categoryStatus.textContent,/1 of 1 discovered orders match.*0 native cards ready/);
  row.getBoundingClientRect=()=>({top:1601,bottom:1801});
  app.trigger();await app.ready();assert.equal(app.requests.length,0);
  row.getBoundingClientRect=()=>({top:1600,bottom:1800});
  app.trigger();await app.ready();assert.equal(app.requests.length,1);
  assert.equal(app.frames[0].style.visibility,'visible');
  assert.match(app.categoryStatus.textContent,/1 native cards ready/);
});
test('native frame failure is local, explicit, and retryable without a history request', async () => {
  const app=harness([{ids:['wrong-order'],next:null},{ids:['001-0000001-0000001'],next:null}],{hasNext:false,selectedSort:null,initialHeading:'Arriving today'});
  await app.tick();
  const row=app.elements['aos-sorted'].children[0];
  assert.match(row.children[0].textContent,/no longer on its source page/);
  assert.equal(app.frames[0].isConnected,false);
  assert.equal(row.children[1].hidden,false);
  row.children[1].onclick();await app.tick();
  assert.equal(app.requests.length,2);
  assert.equal(app.frames[1].mountedCards[0].getAttribute('data-order-id'),'001-0000001-0000001');
});
test('filtering, sorting, and pause retain ready frames and entered state', async () => {
  const app=harness([{ids:['001-0000001-0000001'],next:null}],{hasNext:false,selectedSort:null,initialHeading:'Arriving today'});
  await app.tick();const frame=app.frames[0];frame.contentDocument.typedValue='keep me';
  app.categorySelect.value='returns';app.categorySelect.onchange();
  assert.equal(frame.parentElement.hidden,true);
  app.categorySelect.value='all';app.categorySelect.onchange();
  app.sortSelect.value='original';app.sortSelect.onchange();
  app.sortSelect.value='arrival';app.sortSelect.onchange();
  app.buttons[0].onclick();app.buttons[0].onclick();await app.tick();
  assert.equal(app.requests.length,1);assert.equal(frame.isConnected,true);
  assert.equal(frame.contentDocument.typedValue,'keep me');
});
test('native interaction defers reordering until focus or the popup is released', async () => {
  const app=harness([
    {ids:['002-0000002-0000002'],next:null},
    {ids:['001-0000001-0000001'],next:null},
    {ids:['002-0000002-0000002'],next:null}
  ],{initialHeading:'Arriving today'});
  await app.tick();
  const sourceSecond=app.mutations[1].targets[0].target;
  sourceSecond.querySelectorAll=()=>[{textContent:'Arriving tomorrow'}];
  app.sortSelect.value='arrival';app.sortSelect.onchange();await app.tick();await app.tick();
  const list=app.elements['aos-sorted'];const before=[...list.children];
  const second=app.frames[2];second.interacting=true;
  app.frames[1].mountedCards[0].querySelectorAll=()=>[{textContent:'Arriving tomorrow'}];
  second.mountedCards[0].querySelectorAll=()=>[{textContent:'Arriving today'}];
  second.update();await Promise.resolve();assert.deepEqual(list.children,before);
  second.interacting=false;second.update();await Promise.resolve();
  assert.equal(list.children[0].dataset.aosOrder,'002-0000002-0000002');
  assert.equal(second.isConnected,true);assert.equal(app.requests.length,3);
});
test('pause and tab visibility block queued native loads without disabling ready cards', async () => {
  const app=harness([{ids:['001-0000001-0000001'],next:null}],{hasNext:false,selectedSort:null,initialHeading:'Arriving today'});
  app.buttons[0].onclick();await app.tick();assert.equal(app.requests.length,0);
  app.buttons[0].onclick();app.document.visibilityState='hidden';app.events.visibilitychange();
  await app.tick();assert.equal(app.requests.length,0);
  app.document.visibilityState='visible';app.events.visibilitychange();await app.tick();
  assert.equal(app.requests.length,1);
  app.buttons[0].onclick();assert.equal(app.frames[0].isConnected,true);
});
test('native navigation keeps its action frame alive without changing the chosen sort', async () => {
  const app=harness([{ids:['001-0000001-0000001'],next:null}],{hasNext:false,selectedSort:null,initialHeading:'Arriving today'});
  await app.tick();const frame=app.frames[0];frame.contentDocument={};frame.onload();
  assert.equal(frame.isConnected,true);assert.equal(frame.viewDisposed,true);
  assert.equal(app.sortSelect.value,'arrival');assert.equal(frame.style.height,'900px');
});

test('navigation cancels a pending native frame immediately', async () => {
  const app=harness([{ids:['001-0000001-0000001'],next:null,defer:true}],{hasNext:false,selectedSort:null,initialHeading:'Arriving today'});
  const loading=app.tick();app.context.location.href=origin+'/your-orders/orders?orderFilter=months-3';app.windowEvents.popstate();await loading;
  assert.equal(app.frames[0].isConnected,false);assert.equal(app.timers.length,0);
  assert.match(app.status.textContent,/filter or page changed/);
});
test('live card replacement updates the target; native action results remain accessible', async () => {
  const app=harness([{ids:['001-0000001-0000001'],next:null}],{hasNext:false,selectedSort:null,initialHeading:'Arriving today'});
  await app.tick();const frame=app.frames[0];
  const replacement=card('001-0000001-0000001');
  frame.contentDocument.querySelectorAll=()=>[replacement];
  const observers=app.mutations.length;
  assert.equal(frame.locate()[0],replacement);
  assert.equal(app.mutations.length,observers+1,'a replacement card is observed for status changes');
  assert.equal(app.mutations.at(-1).targets[0].target,replacement);
  assert.equal(frame.locate()[0],replacement);
  assert.equal(app.mutations.length,observers+1,'an unchanged card is not observed twice');
  frame.contentDocument.querySelectorAll=()=>[];
  assert.equal(frame.locate(),null);
  assert.equal(frame.viewDisposed,true);assert.equal(frame.isConnected,true);
  assert.equal(app.sortSelect.value,'arrival');
});

const batchIds=Array.from({length:6},(_,i)=>`${String(i+1).padStart(3,'0')}-0000001-0000001`);
function batchApp(count=6){
  const app = harness(Array.from({length:count},()=>({ids:batchIds,defer:true})),
    {hasNext:false,selectedSort:'arrival',initialIds:batchIds,visible:false});
  for(const row of app.elements['aos-sorted'].children) row.getBoundingClientRect=()=>({top:1000,bottom:1200});
  app.trigger();
  return app;
}
test('four nearby cards start together and each free slot refills without duplicates', async () => {
  const app=batchApp();await app.ready();
  assert.equal(app.requests.length,4);
  assert.equal(new Set(app.requestTimes).size,1);
  app.trigger();await app.ready();assert.equal(app.requests.length,4);
  app.frames[2].onload();await app.ready();assert.equal(app.requests.length,5);
  assert.equal(app.frames[0].mountedCards,undefined,'Other requests stay pending');
  app.frames[0].onload();await app.ready();assert.equal(app.requests.length,6);
  for(const n of [5,1,4,3]){app.frames[n].onload();await app.ready()}
  assert.equal(app.requests.length,6);
  assert.equal(app.timers.length,0);
  assert.deepEqual(app.frames.map(f=>f.mountedCards[0].getAttribute('data-order-id')),batchIds);
});
test('a failed concurrent card frees its slot and can retry while other cards load', async () => {
  const app=batchApp(7);await app.ready();
  const failed=app.frames[1], retry=failed.parentElement.children[1];
  failed.onerror();await app.ready();
  assert.equal(app.requests.length,5);
  assert.equal(failed.isConnected,false);
  assert.equal(retry.disabled,false);assert.equal(retry.hidden,false);
  retry.onclick();await app.ready();assert.equal(app.requests.length,5);
  app.frames[0].onload();await app.ready();assert.equal(app.requests.length,6);
  assert.equal(app.frames[5].parentElement.dataset.aosOrder,batchIds[1]);
  app.frames[5].onload();await app.ready();assert.equal(app.requests.length,7);
  for(const n of [2,3,4,6]){app.frames[n].onload();await app.ready()}
  assert.equal(app.frames[5].style.visibility,'visible');
  assert.equal(app.buttons[0].textContent,'Pause');
  assert.equal(app.timers.length,0);
});
test('pause and hidden tabs stop refills while concurrent requests finish normally', async () => {
  const app=batchApp();await app.ready();app.buttons[0].onclick();
  app.frames[0].onload();app.frames[1].onload();await app.ready();
  assert.equal(app.requests.length,4);assert.equal(app.frames[0].style.visibility,'visible');
  app.document.visibilityState='hidden';app.buttons[0].onclick();await app.ready();
  assert.equal(app.requests.length,4);
  app.document.visibilityState='visible';app.events.visibilitychange();await app.ready();
  assert.equal(app.requests.length,6);
  app.windowEvents.pagehide();await app.ready();
});
test('category and sort changes revise queued work and retain completed frames', async () => {
  const app=batchApp();await app.ready();
  app.categorySelect.value='returns';app.categorySelect.onchange();
  for(const frame of app.frames)frame.onload();await app.ready();
  assert.equal(app.requests.length,4);
  assert.ok(app.frames.every(f=>f.style.visibility==='visible' && f.parentElement.hidden));
  app.sortSelect.value='original';app.sortSelect.onchange();
  app.categorySelect.value='all';app.categorySelect.onchange();await app.ready();
  assert.equal(app.requests.length,4);
  app.sortSelect.value='arrival';app.sortSelect.onchange();await app.ready();
  assert.equal(app.requests.length,6);assert.ok(app.frames.slice(0,4).every(f=>f.isConnected));
  app.windowEvents.pagehide();await app.ready();
});
test('navigation cancels every active request and ignores late completion callbacks', async () => {
  const app=batchApp();await app.ready();
  const late=app.frames.map(f=>f.onload);
  app.context.location.href=origin+'/your-orders/orders?orderFilter=months-3';app.windowEvents.popstate();late.forEach(fn=>fn());await app.ready();
  assert.equal(app.requests.length,4);
  assert.ok(app.frames.every(f=>!f.isConnected && f.onload===null && !f.mountedCards));
  assert.equal(app.timers.length,0);
});
test('discovery shares the four slots, stays sequential, and retains its own delay', async () => {
  const ids=batchIds.slice(0,3);
  const app=harness([
    ...ids.map(()=>({ids,defer:true})),
    {ids:[batchIds[3]],next:20,defer:true},
    {ids:[batchIds[3]],defer:true},
    {ids:[batchIds[4]],next:null,defer:true}
  ],{initialIds:ids,selectedSort:'arrival'});
  await app.ready();assert.equal(app.requests.length,4);
  assert.ok(app.frames[3].title.includes('additional page'));
  assert.equal(app.loadMore.disabled,true);
  app.trigger();await app.ready();assert.equal(app.requests.length,4);
  app.frames[3].onload();await app.ready();assert.equal(app.requests.length,5);
  assert.ok(app.frames[4].title.startsWith('Amazon order '));
  app.frames[0].onload();await app.ready();assert.equal(app.requests.length,5);
  await app.tick();assert.equal(app.requests.length,6);
  assert.ok(app.frames[5].title.includes('additional page'));
  assert.ok(app.requests[5].includes('startIndex=20'));
  assert.ok(app.requestTimes[5]-app.requestTimes[3]>=1800);
  app.windowEvents.pagehide();await app.ready();assert.equal(app.timers.length,0);
});
test('discovery failure pauses new work without canceling concurrent order loads', async () => {
  const app=harness([
    {ids:batchIds,defer:true},{ids:[],defer:true}
  ],{initialIds:batchIds.slice(0,1),selectedSort:'arrival'});
  await app.ready();assert.equal(app.requests.length,2);
  app.frames[1].onload();await app.ready();
  assert.equal(app.buttons[1].hidden,false);assert.equal(app.buttons[0].textContent,'Resume');
  app.frames[0].onload();await app.ready();
  assert.equal(app.frames[0].style.visibility,'visible');
  assert.equal(app.buttons[1].hidden,false);assert.equal(app.requests.length,2);
});
test('visible cards precede discovery, then nearby cards follow arrival order', async () => {
  const app=harness([
    {ids:batchIds,defer:true},{ids:[batchIds[5]],defer:true},
    {ids:batchIds,defer:true},{ids:batchIds,defer:true}
  ],{initialIds:batchIds.slice(0,5),selectedSort:'arrival'});
  const headings=['Arriving Friday','Arriving Wednesday','Arriving tomorrow','Arriving today','Delivered yesterday'];
  app.initialCards.forEach((card,i)=>{card.querySelectorAll=()=>[{textContent:headings[i]}]});
  app.categorySelect.value='arriving';app.categorySelect.onchange();
  const rows=app.elements['aos-sorted'].children;
  for(const row of rows)row.getBoundingClientRect=()=>({top:1000,bottom:1200});
  rows.find(row=>row.dataset.aosOrder===batchIds[0]).getBoundingClientRect=()=>({top:100,bottom:300});
  app.loadMore.onclick();await app.ready();
  assert.equal(app.requests.length,4);
  assert.equal(app.frames[0].parentElement.dataset.aosOrder,batchIds[0]);
  assert.ok(app.frames[1].title.includes('additional page'));
  assert.deepEqual(app.frames.slice(2).map(frame=>frame.parentElement.dataset.aosOrder),[batchIds[3],batchIds[2]]);
  app.windowEvents.pagehide();await app.ready();
});
test('nonmatching waiting rows collapse with important display rules and restore when selected',async()=>{
  const app=harness([],{hasNext:true,selectedCategory:'arriving',selectedSort:'arrival',initialHeading:'Delivered yesterday'});
  const list=app.elements['aos-sorted'],row=list.children[0];
  assert.equal(row.hidden,true);
  assert.equal(row.style.getPropertyValue('display'),'none');
  assert.equal(row.style.getPropertyPriority('display'),'important');
  assert.equal(row.children[1].style.getPropertyValue('display'),'none');
  assert.match(app.categoryStatus.textContent,/No arriving orders found in discovered pages/);
  assert.equal(app.loadMore.hidden,false);assert.equal(app.loadMore.disabled,false);
  await app.ready();assert.equal(app.requests.length,0);
  app.categorySelect.value='delivered';app.categorySelect.onchange();
  assert.equal(row.hidden,false);assert.equal(row.style.getPropertyValue('display'),'block');
  app.sortSelect.value='original';app.sortSelect.onchange();
  assert.equal(list.style.getPropertyValue('display'),'none');
  assert.equal(list.style.getPropertyPriority('display'),'important');
  app.sortSelect.value='arrival';app.sortSelect.onchange();
  assert.equal(list.style.getPropertyValue('display'),'block');
});
test('ready cards hide all loading controls and status changes collapse their rows',async()=>{
  const app=harness([{ids:[batchIds[0]]}],{hasNext:false,selectedCategory:'arriving',selectedSort:'arrival',initialHeading:'Arriving today'});
  // Match the live response to the source card's current status.
  const row=app.elements['aos-sorted'].children[0];
  const loading=app.tick();
  app.frames[0].contentDocument.querySelectorAll()[0].querySelectorAll=()=>[{textContent:'Arriving today'}];
  await loading;
  for(const element of row.children.slice(0,3)){
    assert.equal(element.hidden,true);assert.equal(element.style.getPropertyValue('display'),'none');
    assert.equal(element.style.getPropertyPriority('display'),'important');
  }
  assert.equal(row.hidden,false);
  app.frames[0].mountedCards[0].querySelectorAll=()=>[{textContent:'Delivered today'}];
  app.frames[0].update();await app.ready();
  assert.equal(row.style.getPropertyValue('display'),'none');
  assert.match(app.categoryStatus.textContent,/No arriving orders/);
  app.categorySelect.value='delivered';app.categorySelect.onchange();await app.ready();
  assert.equal(row.style.getPropertyValue('display'),'block');
  assert.equal(app.requests.length,1);
});

test('scroll, resize and intersection events reconsider queued rows without repeating ready frames', async () => {
  const app=batchApp();
  const rows=app.elements['aos-sorted'].children;
  rows.forEach(row=>row.getBoundingClientRect=()=>({top:5000,bottom:5200}));
  await app.ready();assert.equal(app.requests.length,0);
  rows[0].getBoundingClientRect=()=>({top:100,bottom:300});
  app.windowEvents.scroll();await app.ready();assert.equal(app.requests.length,1);
  rows[0].getBoundingClientRect=()=>({top:5000,bottom:5200});
  app.frames[0].onload();await app.ready();assert.equal(app.requests.length,1);
  assert.equal(app.frames[0].style.visibility,'visible');
  rows[1].getBoundingClientRect=()=>({top:-900,bottom:-701});
  app.trigger();await app.ready();assert.equal(app.requests.length,1);
  rows[1].getBoundingClientRect=()=>({top:-900,bottom:-700});
  app.windowEvents.resize();await app.ready();assert.equal(app.requests.length,2);
  app.frames[1].onload();await app.ready();
  assert.equal(app.frames[0].isConnected,true);
  assert.match(app.categoryStatus.textContent,/2 native cards ready/);
});

test('category and date changes bring newly matching or newly sorted rows into loading range', async () => {
  const ids=batchIds.slice(0,2);
  const app=harness([{ids,defer:true},{ids,defer:true}],{hasNext:false,initialIds:ids,selectedCategory:'arriving'});
  const list=app.elements['aos-sorted'];
  app.initialCards[0].querySelectorAll=()=>[{textContent:'Arriving tomorrow'}];
  app.initialCards[1].querySelectorAll=()=>[{textContent:'Delivered yesterday'}];
  for(const row of list.children)row.getBoundingClientRect=()=>row===list.children.find(row=>!row.hidden)?{top:100,bottom:300}:{top:5000,bottom:5200};
  app.sortSelect.value='arrival';app.sortSelect.onchange();await app.ready();
  assert.equal(app.requests.length,1);
  assert.equal(app.frames[0].parentElement.dataset.aosOrder,ids[0]);
  app.frames[0].contentDocument.querySelectorAll()[0].querySelectorAll=()=>[{textContent:'Arriving tomorrow'}];
  app.frames[0].onload();await app.ready();
  app.initialCards[1].querySelectorAll=()=>[{textContent:'Arriving today'}];
  app.mutations[0].callback();await app.ready();
  assert.equal(list.children[0].dataset.aosOrder,ids[1]);
  assert.equal(app.requests.length,2);
  app.frames[1].contentDocument.querySelectorAll()[1].querySelectorAll=()=>[{textContent:'Arriving today'}];
  app.frames[1].onload();await app.ready();
  assert.equal(app.frames[0].isConnected,true);
});

test('fragment and referral URL changes keep loading; real page changes stop it', async () => {
  const app=harness([{ids:['002-0000002-0000002'],next:null}]);
  app.context.location.href+='#top';app.windowEvents.popstate();
  app.context.location.href=app.context.location.href.replace('#top','&ref_=nav_orders');
  await app.tick();
  assert.equal(app.requests.length,1);
  assert.doesNotMatch(app.status.textContent,/filter or page changed/);
  app.context.location.href=origin+'/your-orders/orders?orderFilter=months-3';app.windowEvents.popstate();
  assert.match(app.status.textContent,/filter or page changed/);
});
test('Open on Amazon links to the order details page', () => {
  const app=harness([],{hasNext:false,selectedSort:'arrival'});
  const row=app.elements['aos-sorted'].children[0];
  assert.equal(row.children[2].href,origin+'/gp/your-account/order-details?orderID=001-0000001-0000001');
  assert.equal(row.children[0].getAttribute('role'),null,'per-row notes are not live regions');
});
test('status live regions are not rewritten with identical text', () => {
  const app=harness([],{hasNext:false});
  let writes=0, text=app.categoryStatus.textContent;
  Object.defineProperty(app.categoryStatus,'textContent',{get:()=>text,set:v=>{writes++;text=v}});
  app.categorySelect.onchange();app.categorySelect.onchange();
  assert.equal(writes,0);
});
test('scroll scheduling is coalesced to one pass per animation frame', async () => {
  const app=harness([],{hasNext:false,selectedSort:'arrival'});
  const queued=[];app.context.window.requestAnimationFrame=fn=>{queued.push(fn);return queued.length};
  app.windowEvents.scroll();app.windowEvents.scroll();app.windowEvents.scroll();
  assert.equal(queued.length,1);
  queued[0]();app.windowEvents.scroll();assert.equal(queued.length,2);
});
test('status headings are reparsed only for changed cards', async () => {
  const ids=batchIds.slice(0,2);
  const app=harness([],{hasNext:false,initialIds:ids,selectedCategory:'arriving'});
  let reads=0;
  app.initialCards.forEach(card=>{card.querySelectorAll=s=>{if(s!=='a[href]')reads++;return [{textContent:'Arriving today'}]}});
  app.categorySelect.onchange();reads=0;
  app.buttons[0].onclick();app.buttons[0].onclick(); // Pause/resume re-render without card changes.
  assert.equal(reads,0);
  app.mutations[0].callback();await Promise.resolve();
  assert.ok(reads>0);
});

test('filtered views discover one page per scroll at the bottom, not continuously', async () => {
  const app=harness([{ids:['002-0000002-0000002'],next:20},{ids:['003-0000003-0000003'],next:30},{ids:['004-0000004-0000004'],next:null}],{selectedCategory:'returns'});
  await app.ready();assert.equal(app.requests.length,0,'no scroll, no discovery');
  app.windowEvents.scroll();await app.ready();
  assert.equal(app.requests.length,1);
  await app.ready();assert.equal(app.requests.length,1,'bottom still visible, but one page per scroll');
  app.windowEvents.wheel({type:'wheel',deltaY:-50});await app.ready();
  assert.equal(app.requests.length,1,'upward wheel is not a request for more');
  app.windowEvents.wheel({type:'wheel',deltaY:50});await app.tick();
  assert.equal(app.requests.length,2);
  assert.ok(app.requestTimes[1]-app.requestTimes[0]>=1800,'discovery interval retained');
  app.windowEvents.touchmove({type:'touchmove'});await app.tick();
  assert.equal(app.requests.length,3);
  assert.match(app.status.textContent,/End of the selected order history/);
  app.windowEvents.pagehide();await app.ready();
});
test('scrolling away from the bottom does not queue discovery', async () => {
  const app=harness([{ids:['002-0000002-0000002'],next:null}],{selectedCategory:'returns',visible:false});
  app.windowEvents.scroll();await app.ready();
  assert.equal(app.requests.length,0);
  assert.match(app.status.textContent,/Scroll to the bottom for more/);
});

test('cards already on the page are moved into sorted rows without loading a frame', async () => {
  const ids=batchIds.slice(0,3);
  const app=harness([],{hasNext:false,initialIds:ids,nativeInitial:true,selectedCategory:'arriving',selectedSort:null});
  const headings=['Arriving Friday','Arriving today','Delivered yesterday'];
  app.initialCards.forEach((c,i)=>{c.querySelectorAll=s=>s==='a[href]'?[]:[{textContent:headings[i]}]});
  app.categorySelect.onchange();await app.ready();
  assert.equal(app.requests.length,0,'no embedded copies of cards already on the page');
  const list=app.elements['aos-sorted'];
  assert.deepEqual(list.children.map(r=>r.dataset.aosOrder),[ids[1],ids[0],ids[2]]);
  assert.equal(list.children[0].children.at(-1),app.initialCards[1],'the real card sits in its sorted row');
  assert.equal(app.initialCards[1].style.getPropertyValue('display'),'','arrival rows show the native card');
  assert.equal(list.children[2].hidden,true,'nonmatching rows hide, card included');
  assert.match(app.categoryStatus.textContent,/2 of 3 discovered orders match\. 2 native cards ready/);
  assert.equal(app.initialCards.reduce((n,c)=>n+c.cloneCount,0),0);
  // Original order puts each card back in its own slot, just before its marker.
  app.sortSelect.value='original';app.sortSelect.onchange();
  const slots=app.initialContainer.children;
  for(const c of app.initialCards){const i=slots.indexOf(c);assert.ok(i>=0);assert.equal(slots[i+1].tagName,'#COMMENT')}
  assert.equal(app.initialCards[2].style.getPropertyValue('display'),'none','filtered native card hides in place');
  assert.equal(app.initialCards[1].style.getPropertyValue('display'),'');
  app.sortSelect.value='arrival';app.sortSelect.onchange();
  assert.equal(list.children[0].children.at(-1),app.initialCards[1]);
  assert.equal(app.requests.length,0);
});
test('focus inside a native card defers reordering until released', async () => {
  const ids=batchIds.slice(0,2);
  const app=harness([],{hasNext:false,initialIds:ids,nativeInitial:true,selectedSort:'arrival'});
  const set=(c,text)=>{c.querySelectorAll=s=>s==='a[href]'?[]:[{textContent:text}]};
  set(app.initialCards[0],'Arriving today');set(app.initialCards[1],'Arriving tomorrow');
  app.sortSelect.onchange();
  const list=app.elements['aos-sorted'],order=()=>list.children.map(r=>r.dataset.aosOrder);
  assert.deepEqual(order(),ids);
  const input=node('input');app.initialCards[0].append(input);app.document.activeElement=input;
  set(app.initialCards[1],'Out for delivery');set(app.initialCards[0],'Arriving Friday');
  app.mutations[0].callback();await Promise.resolve();
  assert.deepEqual(order(),ids,'no movement while the user is typing in a card');
  app.document.activeElement=null;app.events.focusout();await Promise.resolve();
  assert.deepEqual(order(),[ids[1],ids[0]],'leaving the card applies the deferred sort');
});
test('embedded cards are shown once parsed, and their later load event only resizes', async () => {
  let poll;
  const app=harness([{ids:['001-0000001-0000001'],next:null,defer:true}],{hasNext:false,selectedSort:null,initialHeading:'Arriving today'});
  app.context.setInterval=fn=>{poll=fn;return {}};
  app.trigger();await app.ready();
  // The initial card (non-native in this harness) is loading; simulate a parsed document.
  const frame=app.frames[0],doc=frame.contentDocument;
  doc.URL=app.requests[0];doc.readyState='loading';poll();await app.ready();
  assert.notEqual(frame.style.visibility,'visible','not shown while still parsing');
  doc.readyState='interactive';poll();await app.ready();
  assert.equal(frame.style.visibility,'visible','shown before the load event');
  frame.onload();await app.ready();
  assert.notEqual(frame.viewDisposed,true,'the same document finishing its load is not navigation');
  frame.contentDocument={};frame.onload();
  assert.equal(frame.viewDisposed,true,'a new document is native navigation');
});
