// Frame isolation unit checks. Browser layout/interaction is tested separately.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../frame-view.js'),'utf8');
function fixture({wide=false}={}){
  let writes=0;const mutations=[],rafs=[],listeners=new Map();
  function style(){
    const values=new Map();
    return {getPropertyValue:name=>values.get(name)?.[0]||'',getPropertyPriority:name=>values.get(name)?.[1]||'',
      setProperty(name,value,priority=''){writes++;values.set(name,[value==='0'&&name!=='display'?'0px':value,priority])},removeProperty(name){writes++;values.delete(name)},
      get height(){return this.getPropertyValue('height')},set height(value){this.setProperty('height',value)}};
  }
  const descendants=node=>node.children.flatMap(child=>[child,...descendants(child)]);
  function node(tag='div',options={}){
    const el={tagName:tag.toUpperCase(),children:[],style:style(),attributes:new Map(),isConnected:true,bottom:300,...options,
      append(...nodes){for(const child of nodes){child.parentElement=this;child.ownerDocument=this.ownerDocument;this.children.push(child)}},
      remove(){const children=this.parentElement?.children;const index=children?.indexOf(this);if(index>=0)children.splice(index,1);this.isConnected=false},
      contains(target){for(let n=target;n;n=n.parentElement)if(n===this)return true;return false},
      closest(){for(let n=this;n;n=n.parentElement)if(n.isCard)return n;return null},
      matches(selector){if(selector==='.a-popover-backdrop')return !!this.backdrop;return !!this.modal},
      getClientRects(){for(let n=this;n;n=n.parentElement)if(n.style.getPropertyValue('display')==='none')return [];return [{}]},
      getBoundingClientRect(){return {top:0,bottom:this.bottom}},
      hasAttribute(name){return this.attributes.has(name)},getAttribute(name){return this.attributes.get(name)||null},setAttribute(name,value){writes++;this.attributes.set(name,value)}};
    return el;
  }
  const doc={baseURI:'https://www.amazon.com/your-orders/orders',forms:[],createElement:tag=>node(tag),
    querySelectorAll(selector){const all=descendants(this.body);return selector.startsWith('a[href]')?all.filter(x=>x.tagName==='A'):all.filter(x=>x.portal)},
    addEventListener(name,fn){listeners.set(name,fn)},removeEventListener(name){listeners.delete(name)}};
  doc.body=node('body');doc.head=node('head');doc.documentElement=node('html');
  for(const el of [doc.body,doc.head,doc.documentElement])el.ownerDocument=doc;
  doc.activeElement=doc.body;
  doc.defaultView={scrollY:0,scrollTo(x,y){this.scrollY=y;this.scrollX=x},getComputedStyle:el=>({display:el.style.getPropertyValue('display')||'block',visibility:'visible',position:el.fixed?'fixed':'absolute',marginBottom:el.style.getPropertyValue('margin-bottom'),borderTopWidth:el.style.getPropertyValue('border-top-width'),borderBottomWidth:el.style.getPropertyValue('border-bottom-width')})};
  const outer=node(),card=node('article',{isCard:true}),cardContents=node(),otherCard=node('article',{isCard:true});
  doc.body.append(outer);outer.append(card,otherCard);card.append(cardContents);
  if(wide){
    outer.style.setProperty('min-width','1400px','important');
    outer.style.setProperty('width','1500px');
    outer.style.setProperty('overflow-y','scroll');
    doc.documentElement.style.setProperty('overflow-x','scroll','important');
  }
  const portalParent=node(),popup=node('div',{portal:true,bottom:550}),chrome=node();
  doc.body.append(portalParent);portalParent.append(popup,chrome);popup.style.setProperty('display','none');
  const frame=node('iframe');frame.contentDocument=doc;
  const parentDoc={activeElement:null};
  const window={innerHeight:900,requestAnimationFrame(fn){rafs.push(fn);return fn},cancelAnimationFrame(fn){const i=rafs.indexOf(fn);if(i>=0)rafs.splice(i,1)},addEventListener(){},removeEventListener(){}};
  vm.runInNewContext(source,{window,document:parentDoc,URL,
    MutationObserver:class{constructor(fn){this.fn=fn;mutations.push(this)}observe(){}disconnect(){this.disconnected=true}},
    ResizeObserver:class{observe(){}disconnect(){}}});
  let changes=0;
  const view=window.AOSFrameView.mount(frame,[card],()=>changes++);
  const flush=()=>{let remaining=20;while(rafs.length){assert.ok(remaining-->0,'Animation updates must settle');rafs.shift()()}};
  return {node,doc,frame,card,cardContents,otherCard,outer,popup,portalParent,chrome,view,parentDoc,listeners,flush,mutations,api:window.AOSFrameView,writes:()=>writes,changes:()=>changes};
}
test('isolation preserves the entire native card and existing portal ancestry',()=>{
  const f=fixture();
  assert.equal(f.cardContents.style.getPropertyValue('display'),'');
  assert.equal(f.otherCard.style.getPropertyValue('display'),'none');
  assert.equal(f.portalParent.style.getPropertyValue('display'),'');
  assert.equal(f.popup.style.getPropertyValue('display'),'none');
  assert.equal(f.chrome.style.getPropertyValue('display'),'none');
});
test('layout refreshes settle without repeatedly writing zero-valued styles',()=>{
  const f=fixture();const before=f.writes();f.view.refresh();f.flush();f.view.refresh();f.flush();
  assert.equal(f.writes(),before);
});
test('a portal added inside a previously hidden branch is revealed',()=>{
  const f=fixture();const dialog=f.node('dialog',{portal:true,modal:true});f.chrome.append(dialog);
  f.mutations[0].fn([{type:'childList',target:f.chrome}]);f.flush();
  assert.equal(f.chrome.style.getPropertyValue('display'),'');
  assert.equal(f.frame.style.height,'900px');assert.equal(f.view.interacting(),true);
});
test('popover height expands and shrinks without a viewport feedback loop',()=>{
  const f=fixture();assert.equal(f.frame.style.height,'304px');
  f.popup.style.setProperty('display','block');f.view.refresh();f.flush();
  assert.equal(f.frame.style.height,'554px');
  f.popup.style.setProperty('display','none');f.view.refresh();f.flush();
  assert.equal(f.frame.style.height,'304px');
});
test('focus and portal visibility identify interactions without synthetic clicks',()=>{
  const f=fixture();assert.equal(f.view.interacting(),false);
  f.parentDoc.activeElement=f.frame;f.doc.activeElement=f.cardContents;assert.equal(f.view.interacting(),true);
  f.doc.activeElement=f.doc.body;assert.equal(f.view.interacting(),false);
  f.popup.style.setProperty('display','block');assert.equal(f.view.interacting(),true);
});
test('native links and forms preserve explicit targets, hashes, downloads and script controls',()=>{
  const f=fixture();const specs=[['/details',null,false],['/product','_blank',false],['#menu',null,false],['/invoice',null,true],['javascript:void(0)',null,false]];
  const links=specs.map(([href,target,download])=>{const link=f.node('a');link.setAttribute('href',href);if(target)link.setAttribute('target',target);if(download)link.setAttribute('download','invoice');f.card.append(link);return link});
  const form=f.node('form');f.doc.forms.push(form);f.api.navigation(f.doc);
  assert.deepEqual(links.map(link=>link.getAttribute('target')),['_top','_blank',null,null,null]);
  assert.equal(form.getAttribute('target'),'_top');
});
test('dispose restores extension-owned styles and disconnects observers',()=>{
  const f=fixture();f.view.dispose();
  assert.equal(f.otherCard.style.getPropertyValue('display'),'');
  assert.equal(f.outer.style.getPropertyValue('margin-top'),'');
  assert.equal(f.mutations[0].disconnected,true);assert.equal(f.listeners.size,0);
});

test('fixed popup sizing does not grow with its own viewport edge',()=>{
  const f=fixture();f.popup.fixed=true;f.popup.style.setProperty('display','block');
  f.popup.getBoundingClientRect=()=>({top:0,bottom:parseFloat(f.frame.style.height)});
  f.view.refresh();f.flush();assert.equal(f.frame.style.height,'900px');
  f.view.refresh();f.flush();assert.equal(f.frame.style.height,'900px');
});
test('page width constraints and root scrollbars are normalized and restored on disposal',()=>{
  const f=fixture({wide:true});
  for(const el of [f.doc.documentElement,f.doc.body,f.outer,f.card]){
    assert.equal(el.style.getPropertyValue('min-width'),'0px');
    assert.equal(el.style.getPropertyPriority('min-width'),'important');
    assert.equal(el.style.getPropertyValue('max-width'),'100%');
  }
  assert.equal(f.doc.documentElement.style.getPropertyValue('overflow-x'),'hidden');
  assert.equal(f.doc.body.style.getPropertyValue('overflow-y'),'hidden');
  assert.equal(f.outer.style.getPropertyValue('overflow-y'),'visible');
  assert.equal(f.popup.style.getPropertyValue('overflow-y'),'','Native menus keep their scrolling');
  assert.equal(f.cardContents.style.getPropertyValue('width'),'','Native control layout is unchanged');
  f.view.dispose();
  assert.equal(f.outer.style.getPropertyValue('min-width'),'1400px');
  assert.equal(f.outer.style.getPropertyPriority('min-width'),'important');
  assert.equal(f.outer.style.getPropertyValue('width'),'1500px');
  assert.equal(f.doc.documentElement.style.getPropertyValue('overflow-x'),'scroll');
});
test('image loads and overflowing card content resize the frame and can shrink again',()=>{
  const f=fixture();f.card.scrollHeight=680;
  f.listeners.get('load')();f.flush();assert.equal(f.frame.style.height,'684px');
  f.card.scrollHeight=200;f.listeners.get('load')();f.flush();assert.equal(f.frame.style.height,'304px');
});
test('card margins and borders fit while overflowing content grows and shrinks',()=>{
  const f=fixture();
  f.card.style.setProperty('margin-bottom','12px');
  f.card.style.setProperty('border-top-width','2px');
  f.card.style.setProperty('border-bottom-width','3px');
  f.card.scrollHeight=295;
  f.view.refresh();f.flush();assert.equal(f.frame.style.height,'316px');
  f.card.scrollHeight=680;
  f.listeners.get('load')();f.flush();assert.equal(f.frame.style.height,'701px');
  f.card.scrollHeight=295;
  f.listeners.get('load')();f.flush();assert.equal(f.frame.style.height,'316px');
  const before=f.writes();f.view.refresh();f.flush();assert.equal(f.writes(),before);
});
