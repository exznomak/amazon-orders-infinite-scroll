// Synthetic Amazon-shaped documents. No accounts, purchases, or network services.
module.exports = function orders(url, totalOrders=0) {
  const page=Number(new URL(url).searchParams.get('startIndex')||0);
  const ids=totalOrders ? Array.from({length:Math.min(10,totalOrders-page)},(_,i)=>page+i+1) : page===0 ? [1,2,6] : page===10 ? [3,4] : [5];
  const heading={1:'Arriving tomorrow',2:'Arriving today',3:'Arriving Wednesday',4:'Arriving today',5:'Arriving Friday',6:'Delivered yesterday'};
  const order=id=>String(id).padStart(3,'0')+'-0000001-0000001';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Native order test</title>
    <style>body{margin:0;font:16px Arial}.order-card{padding:16px;border:1px solid #bbb;margin:12px 0;min-height:230px;box-sizing:border-box}button,a,input{margin:6px}#portal{display:none;position:absolute;top:250px;left:20px;background:white;border:2px solid black;padding:15px}.chrome{height:50px}dialog{width:320px}dialog::backdrop{background:#8888}</style>
    <style>
      section, [hidden]{display:block!important}
      ${!totalOrders ? '#aos-sorted>[data-aos-order="005-0000001-0000001"]{margin-top:2400px!important}' : ''}
      html.embedded, html.embedded body{overflow:scroll!important}
      .embedded main{width:1500px;min-width:1400px;height:320px;overflow:scroll}
    </style></head><body><header class="chrome">Unrelated navigation</header><main>
    ${ids.map(id=>`<article class="order-card" data-order-id="${order(id)}"><header>Order ${order(id)}</header><div class="delivery-box"><h3 class="shipment-status">${totalOrders ? 'Arriving today' : heading[id]}</h3><div class="actions">
    <a class="track" href="/fixture/tracking?orderID=${order(id)}">Track package</a>
    <a class="details" href="/fixture/details?orderID=${order(id)}">Order details</a>
    <a class="product" href="/fixture/product" target="_blank">Product</a>
    <a class="hash" href="#native-target">Jump within page</a>
    <a class="download" href="/fixture/invoice" download="invoice.txt">Download</a>
    <button type="button" class="invoice" data-action="invoice">Invoice</button>
    <button type="button" class="dialog-button">Return options</button>
    <button type="button" class="inline" onclick="this.dataset.clicked=String(Number(this.dataset.clicked||0)+1)">Buy again fixture</button>
    <form><label>Note <input name="note"></label><button type="submit">Save note</button><output></output></form>
    <span id="native-target">Native target</span></div></div></article>`).join('')}
    ${(totalOrders ? page+10<totalOrders : page<20)?`<div class="a-pagination"><span class="a-last"><a href="/your-orders/orders?orderFilter=year-2026&startIndex=${page+10}">Next</a></span></div>`:''}
    </main><aside class="portal-parent"><div id="portal" role="menu"><button class="close-menu">Close invoice menu</button><a href="/fixture/invoice">Invoice link</a></div><div class="chrome">Unrelated recommendation</div></aside><footer class="chrome">Footer</footer>
    <script>
    if(window!==window.top)document.documentElement.classList.add('embedded');
    window.fixtureIdentity=Math.random();window.actions=[];
    document.addEventListener('click',function(event){
      const control=event.target.closest('button');if(!control)return;
      const type=control.className;
      if(type==='invoice'){const portal=document.getElementById('portal');portal.style.display='block';portal.dataset.order=control.closest('.order-card').dataset.orderId}
      if(type==='close-menu')document.getElementById('portal').style.display='none';
      if(type==='dialog-button'){let dialog=document.querySelector('dialog');if(!dialog){dialog=document.createElement('dialog');dialog.innerHTML='<p>Native dialog fixture</p><input aria-label="Dialog input"><button class="close-dialog">Close dialog</button>';document.body.append(dialog)}dialog.showModal()}
      if(type==='close-dialog')control.closest('dialog').close();
      window.actions.push({type,trusted:event.isTrusted});
    });
    document.addEventListener('submit',function(event){event.preventDefault();event.target.querySelector('output').textContent=event.target.elements.note.value;window.actions.push({type:'submit',trusted:event.isTrusted})});
    </script></body></html>`;
};
