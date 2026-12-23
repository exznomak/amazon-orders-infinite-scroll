/* Amazon Orders Scroll — no dependencies, extension APIs, storage, or third-party services. */
(() => {
  'use strict';
  if (window !== window.top || document.getElementById('aos-controls')) return;
  const CARD = '.order-card, .order, [data-order-id]';
  const HEADINGS = '.delivery-box__primary-text, .shipment-status, .order-status, .delivery-box .a-size-medium, .delivery-box h3';
  // Open Amazon popups in the top document that indicate the user is mid-interaction.
  const TOP_POPUPS = '.a-popover[aria-hidden="false"], .a-popover-modal[aria-hidden="false"], dialog[open], [aria-modal="true"]';
  const MIN_INTERVAL = 1800;
  const MAX_LOADS = 4;
  const PRELOAD_MARGIN = 700;
  const RE_WHITESPACE = /\s+/g;
  const RE_APOSTROPHE = /[’']/g;
  const RE_STATUS_PREFIX = /^(?:your |this )?(?:order|package|shipment|item)\s+(?:(?:has been|has|was|is)\s+)?/i;
  const RE_RETURNS = /^(?:return(?:ed| started| requested| received| complete(?:d)?| in progress| on the way| approved| authorized)|refund(?:ed| (?:has been )?issued| complete(?:d)?| pending| processing)|replacement (?:ordered|sent|shipped))\b/i;
  const RE_CANCELED = /^(?:cancel(?:ed|led)|cancellation (?:confirmed|complete(?:d)?))\b/i;
  const RE_DELIVERED = /^delivered\b/i;
  const RE_DELIVERED_CARRIER = /^delivered to (?:a |the )?carrier\b/i;
  const RE_ARRIVING = /^(?:(?:(?:now|still) )?arriv(?:ing|es|al)|out for delivery|shipped|shipping|preparing (?:for shipment|to ship)|not yet (?:shipped|delivered)|running late|(?:now )?expected|on (?:the|its) way|in transit|ordered|delivery (?:date (?:pending|scheduled)|estimate|scheduled|rescheduled|delayed|attempted)|delayed|attempted delivery|we will (?:email|notify) you when (?:we have|your order ships))\b/i;
  const RE_ORDER_ID = /\b\d{3}-\d{7}-\d{7}\b/;
  const RE_ESTIMATE = /\b(?:arriv(?:ing|es|al)|expected|delivery (?:date scheduled|estimate|scheduled|rescheduled)|out for delivery)\b(.*)/i;
  const RE_PREVIOUSLY = /\b(?:previously|originally)\b/i;
  const RE_TODAY = /\btoday\b/i;
  const RE_TOMORROW = /\btomorrow\b/i;
  const RE_OUT_FOR_DELIVERY = /^out for delivery\b/i;
  const RE_MONTH = /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2})(?:,?\s+(20\d{2}))?\b/i;
  const RE_WEEKDAY = /\b(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b/i;
  const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  const WEEKDAYS = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];

  function cards(doc) {
    return [...doc.querySelectorAll(CARD)].filter(el =>
      !el.parentElement?.closest(CARD) && orderId(el));
  }
  function orderId(el) {
    const explicit = el.getAttribute('data-order-id');
    if (explicit) return explicit;
    for (const link of el.querySelectorAll('a[href]')) {
      try {
        const url = new URL(link.href);
        const id = url.searchParams.get('orderID') || url.searchParams.get('orderId');
        if (id) return id;
      } catch { /* Not a navigable URL. */ }
    }
    return el.textContent.match(RE_ORDER_ID)?.[0] || null;
  }
  // Read shipment/status headings, never product titles or action labels such as
  // "Return or replace items". A mixed order can belong to several categories.
  function headingCategory(text) {
    text = text.trim().replace(RE_WHITESPACE, ' ')
      .replace(RE_APOSTROPHE, "'").replace(RE_STATUS_PREFIX, '');
    if (RE_RETURNS.test(text)) return 'returns';
    if (RE_CANCELED.test(text)) return 'canceled';
    if (RE_DELIVERED.test(text) && !RE_DELIVERED_CARRIER.test(text)) return 'delivered';
    if (RE_ARRIVING.test(text)) return 'arriving';
    return null;
  }
  function categories(card) {
    const result = new Set();
    const headings = card.querySelectorAll(HEADINGS);
    for (const heading of headings) {
      const category = headingCategory(heading.textContent);
      if (category) result.add(category);
    }
    return result;
  }
  // Only parse dates in active shipment headings, never product or order dates.
  function arrivalDate(card, now = new Date()) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const day = 86400000;
    let earliest = Infinity;
    for (const heading of card.querySelectorAll(HEADINGS)) {
      const text = heading.textContent.trim().replace(RE_WHITESPACE, ' ');
      if (headingCategory(text) !== 'arriving') continue;
      // A shipping/attempt date is not an arrival estimate.
      const estimate = text.match(RE_ESTIMATE);
      if (!estimate) continue;
      const arrival = estimate[0].split(RE_PREVIOUSLY)[0];
      let date;
      if (RE_TODAY.test(arrival) || RE_OUT_FOR_DELIVERY.test(arrival)) date = today;
      else if (RE_TOMORROW.test(arrival)) date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
      else {
        const month = arrival.match(RE_MONTH);
        if (month) {
          const index = MONTHS.indexOf(month[1].slice(0,3).toLowerCase());
          let year = month[3] ? Number(month[3]) : today.getFullYear();
          // Infer the closest year, keeping recent overdue estimates in the past.
          if (!month[3] && index - today.getMonth() < -6) year++;
          if (!month[3] && index - today.getMonth() > 6) year--;
          date = new Date(year, index, Number(month[2]));
          if (date.getMonth() !== index || date.getDate() !== Number(month[2])) continue;
        } else {
          const weekday = arrival.match(RE_WEEKDAY);
          if (weekday) {
            const index = WEEKDAYS.indexOf(weekday[1].toLowerCase());
            date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (index - today.getDay() + 7) % 7);
          }
        }
      }
      if (date) earliest = Math.min(earliest, Math.round((date - today) / day));
    }
    return earliest;
  }
  function safeNext(doc, base) {
    const link = doc.querySelector('.a-pagination .a-last:not(.a-disabled) a[href], a.s-pagination-next:not(.s-pagination-disabled)[href], a[rel="next"][href]');
    if (!link) return null;
    return safePage(link.getAttribute('href'), base);
  }
  function safePage(href, base) {
    let url;
    try { url = new URL(href, base); }
    catch { return null; }
    const current = new URL(base);
    if (url.origin !== location.origin ||
        !/^\/(your-orders\/orders(?:\/|$)|gp\/(?:your-account|css)\/order-history(?:\/|$))/.test(url.pathname)) return null;
    // Follow Amazon's actual link, but never cross the user's active filters.
    for (const key of ['orderFilter', 'digitalOrders', 'unifiedOrders', 'search', 'orderSearchText']) {
      if (url.searchParams.get(key) !== current.searchParams.get(key)) return null;
    }
    return url.href;
  }
  function pageKey(href) {
    const url = new URL(href);
    url.hash = '';
    url.pathname = url.pathname.replace(/\/ref=[^/]*$/, '');
    for (const key of [...url.searchParams.keys()]) {
      if (/^(ref|ref_|refRID|pf_rd_)/.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return url.href;
  }

  const initial = cards(document);
  if (!initial.length) return; // Sign-in, empty history, unsupported markup: leave Amazon alone.
  const seen = new Set(initial.map(orderId));
  const visited = new Set([pageKey(location.href)]);
  const startUrl = location.href;
  const startKey = pageKey(startUrl);
  // Fragment links and Amazon's ref= rewrites are not a different history page.
  const onStartPage = () => pageKey(location.href) === startKey;
  let next = safeNext(document, startUrl);
  const pagination = document.querySelector('.a-pagination, .s-pagination-container');
  const anchor = pagination ? pagination.closest('.a-row') || pagination : initial[initial.length - 1];
  const host = document.createElement('div');
  host.id = 'aos-controls';
  // Shadow DOM isolates the small controls from Amazon's styles without changing cards.
  const shadow = host.attachShadow({mode: 'open'});
  shadow.innerHTML = `<style>
    :host { display:block; margin:16px 0; font:14px/1.5 Arial,sans-serif; color:#0f1111 }
    .bar { padding:12px 16px; border:1px solid #d5d9d9; border-radius:8px; background:#fff }
    button,a { margin-left:12px } button { cursor:pointer; border:1px solid #adb1b8;
      border-radius:7px; background:#fff; padding:5px 12px; color:#0f1111; font:inherit }
    button:focus-visible,a:focus-visible { outline:3px solid #007185 }
    a { color:#007185 } [hidden] { display:none!important }
  </style><div class="bar"><span role="status" aria-live="polite"></span><button type="button">Pause</button><button type="button" hidden>Retry</button><a>Open next page normally</a></div>`;
  const status = shadow.querySelector('span');
  const [pauseButton, retryButton] = shadow.querySelectorAll('button');
  const fallback = shadow.querySelector('a');
  const stack = document.createElement('div');
  stack.id = 'aos-pages';
  anchor.before(stack, host);
  // Keep native pagination available for fallback; no rewriting its links or handlers.
  let paused = false, pageLoading = false, disposed = false, historyStopped = false;
  let lastPageStart = -Infinity, timer, activeLoads = 0, loaded = 0, requested = false;
  const pending = new Set();
  let category = 'arriving', sort = 'arrival', preloadDefault = true;
  const entries = [], cleanups = [], sourceViews = new Map();
  const filterHost = document.createElement('div');
  filterHost.id = 'aos-categories';
  const filterShadow = filterHost.attachShadow({mode: 'open'});
  filterShadow.innerHTML = `<style>
    :host { display:block; margin:16px 0; font:14px/1.5 Arial,sans-serif; color:#0f1111 }
    .bar { padding:12px 16px; border:1px solid #d5d9d9; border-radius:8px; background:white }
    select,button { font:inherit; margin:0 8px; padding:5px } p { margin:8px 0 0 }
    :focus-visible { outline:3px solid #007185 }
  </style><div class="bar"><label>Order category <select>
    <option value="all">All orders</option><option value="arriving">Arriving</option>
    <option value="delivered">Delivered</option><option value="canceled">Canceled</option>
    <option value="returns">Returns</option><option value="other">Other / unknown</option>
  </select></label><label>Sort <select id="aos-sort">
    <option value="arrival">Arrival soonest</option><option value="original">Original order</option>
  </select></label><span role="status" aria-live="polite"></span>
  <button type="button">Load next page</button>
  <p>Filters and sorting apply to loaded orders only. Mixed orders may appear in multiple categories.
  Arriving discovers up to three pages; scroll to the bottom for more. Native cards load as you approach them, up to four at a time, with unknown dates last.</p></div>`;
  initial[0].before(filterHost);
  const categorySelect = filterShadow.querySelector('select');
  const sortSelect = filterShadow.querySelector('#aos-sort');
  const categoryStatus = filterShadow.querySelector('span');
  const loadMore = filterShadow.querySelector('button');
  categorySelect.value = category;
  sortSelect.value = sort;
  const sortedHost = document.createElement('div');
  sortedHost.id = 'aos-sorted';
  filterHost.after(sortedHost);
  const canMove = typeof sortedHost.moveBefore === 'function';
  if (!canMove) { sort = 'original'; sortSelect.value = sort; sortSelect.disabled = true; }
  let refreshQueued = false;
  function refresh() {
    if (disposed || refreshQueued) return;
    refreshQueued = true;
    Promise.resolve().then(() => {
      refreshQueued = false;
      if (!disposed) { applyCategory(); schedule(); }
    });
  }
  function observeCards(group, pageCards) {
    // Only the observed entries need their status headings parsed again.
    const observer = new MutationObserver(() => { for (const entry of group) entry.dirty = true; refresh(); });
    for (const card of pageCards) observer.observe(card, {subtree:true, childList:true, characterData:true,
      attributes:true, attributeFilter:['class', 'hidden', 'aria-hidden']});
    cleanups.push(() => observer.disconnect());
  }
  function register(pageCards, sourceFrame = null, sourceUrl = startUrl) {
    const added = [];
    for (const card of pageCards) {
      const entry = {id:orderId(card), card, sourceFrame, sourceUrl, state:'idle', frame:null, view:null,
        liveCard:null, action:false, matches:false, dirty:true, parsedCard:null, parsedDay:null, groups:null, arrival:Infinity,
        display:card.style.getPropertyValue('display'), priority:card.style.getPropertyPriority('display')};
      entry.row = document.createElement('section');
      entry.row.dataset.aosOrder = entry.id;
      entry.row.style.cssText = 'min-height:240px;margin:0 0 16px';
      entry.note = document.createElement('p');
      entry.note.textContent = `Order ${entry.id} — loads as you scroll closer.`;
      entry.retry = document.createElement('button');
      entry.retry.type = 'button'; entry.retry.textContent = 'Retry order'; shown(entry.retry, false);
      entry.retry.onclick = () => {
        if (disposed || entry.state !== 'error') return;
        entry.state = 'idle'; shown(entry.retry, false);
        entry.note.textContent = `Order ${entry.id} — loads as you scroll closer.`;
        schedule();
      };
      entry.link = document.createElement('a');
      entry.link.textContent = 'Open on Amazon'; entry.link.target = '_top';
      entry.link.href = `${location.origin}/gp/your-account/order-details?orderID=${encodeURIComponent(entry.id)}`;
      entry.link.style.marginLeft = '12px';
      entry.row.append(entry.note, entry.retry, entry.link);
      // Cards already in this document need no embedded copy: moveBefore() places the
      // real node (handlers, state, focus intact) in its sorted row, and back again.
      entry.native = canMove && card.ownerDocument === document;
      if (entry.native) {
        entry.home = document.createComment(`aos-order ${entry.id}`);
        card.parentElement.insertBefore(entry.home, card);
        entry.state = 'ready'; entry.liveCard = card;
        entry.row.style.minHeight = '0';
        for (const element of [entry.note, entry.retry, entry.link]) shown(element, false);
      }
      sortedHost.append(entry.row);
      rowObserver.observe(entry.row);
      entries.push(entry);
      added.push(entry);
    }
    observeCards(added, pageCards);
  }
  function setText(element, text) {
    // Rewriting identical text re-announces polite live regions.
    if (element.textContent !== text) element.textContent = text;
  }
  function shown(element, show, display = 'block') {
    element.hidden = !show;
    const value = show ? display : 'none';
    if (element.style.getPropertyValue('display') !== value || element.style.getPropertyPriority('display') !== 'important') {
      element.style.setProperty('display', value, 'important');
    }
  }
  let popupMemo = null, sortDeferred = false;
  // Moved page cards have no frame to report the end of an interaction. When a sort
  // waited on one, try again after focus leaves, a click or key, or a popup toggles.
  function retryDeferred() { if (sortDeferred && !disposed) window.requestAnimationFrame(refresh); }
  const INTERACTION_END = ['focusout', 'click', 'keyup', 'toggle'];
  function topPopupOpen() {
    popupMemo ??= [...document.querySelectorAll(TOP_POPUPS)].some(node => node.getClientRects().length > 0);
    return popupMemo;
  }
  function engaged(entry) {
    if (entry.state !== 'ready') return false;
    if (entry.native) return entry.card.contains(document.activeElement) || topPopupOpen();
    return entry.action || entry.view?.interacting();
  }
  function place(entry) {
    // Cards only move between their row and their original slot (before the marker).
    const parent = sort === 'arrival' ? entry.row : entry.home.parentElement;
    if (parent && entry.card.parentElement !== parent) parent.moveBefore(entry.card, sort === 'arrival' ? null : entry.home);
  }
  function applyCategory(explicit = false) {
    const matches = [], unmatched = [], sourceFrames = new Set(), allSourceFrames = new Set(), now = new Date();
    const day = now.toDateString(); // Relative dates ("tomorrow", weekdays) expire at midnight.
    popupMemo = null;
    for (const entry of entries) {
      if (entry.sourceFrame) allSourceFrames.add(entry.sourceFrame);
      const card = entry.liveCard || entry.card;
      if (explicit || entry.dirty || entry.parsedCard !== card || entry.parsedDay !== day) {
        entry.groups = categories(card); entry.arrival = arrivalDate(card, now);
        entry.dirty = false; entry.parsedCard = card; entry.parsedDay = day;
      }
      const groups = entry.groups;
      let match = category === 'all' || (category === 'other' ? !groups.size : groups.has(category));
      // A status update must not hide a card while the user is using it.
      if (!explicit && sort === 'arrival' && entry.matches && engaged(entry)) match = true;
      entry.matches = match;
      if (match) {
        matches.push(entry);
        if (entry.sourceFrame) sourceFrames.add(entry.sourceFrame);
      } else unmatched.push(entry);
      if (entry.native) place(entry);
      // Native cards shown in arrival rows rely on the row for filtering.
      if (match && sort === 'original' || entry.native && sort === 'arrival') {
        if (entry.display) entry.card.style.setProperty('display', entry.display, entry.priority);
        else entry.card.style.removeProperty('display');
      } else entry.card.style.setProperty('display', 'none', 'important');
      shown(entry.row, match);
      entry.retry.disabled = paused || disposed || entry.state !== 'error';
      if (match && sort === 'arrival') entry.view?.refresh();
    }
    for (const frame of allSourceFrames) {
      shown(frame, sort === 'original' && sourceFrames.has(frame));
      if (!frame.hidden) sourceViews.get(frame)?.refresh();
    }
    shown(sortedHost, sort === 'arrival');
    // Keep both reading order and iframe state. Never detach ready frame rows.
    sortDeferred = sort === 'arrival' && entries.some(entry => entry.matches && engaged(entry));
    if (sort === 'arrival' && !sortDeferred) {
      matches.sort((a,b) => a.arrival - b.arrival);
      const wanted = [...matches, ...unmatched];
      wanted.forEach((entry,index) => {
        if (sortedHost.children[index] !== entry.row) sortedHost.moveBefore(entry.row, sortedHost.children[index] || null);
      });
    }
    const count = `${matches.length} of ${entries.length} discovered orders match.`;
    setText(categoryStatus, !matches.length && category === 'arriving'
      ? 'No arriving orders found in discovered pages.'
      : sort === 'arrival'
        ? `${count} ${matches.filter(entry => entry.state === 'ready').length} native cards ready. Remaining cards load as you scroll.`
        : count);
    loadMore.hidden = !next;
    loadMore.disabled = paused || pageLoading || requested || disposed || historyStopped;
  }
  function render(message) {
    setText(status, message || (!canMove ? 'Arrival sorting requires Chrome 133 or newer. Original order is available.' :
      `${seen.size} orders discovered. ${!next ? 'End of the selected order history.' : preloading() ? 'Discovering up to three pages…' : 'Scroll to the bottom for more.'}`));
    fallback.hidden = !next || disposed;
    if (next) fallback.href = next;
    pauseButton.textContent = paused ? 'Resume' : 'Pause';
    applyCategory();
  }
  function distance(row) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom < 0) return -rect.bottom;
    return Math.max(0, rect.top - innerHeight);
  }
  function preloading() { return preloadDefault && loaded < 2; }
  function nearBottom() { return host.getBoundingClientRect().top < innerHeight + PRELOAD_MARGIN; }
  // All orders discovers continuously near the bottom. Filtered views may show few
  // rows, leaving the bottom always in view, so they discover one page per scroll
  // (or wheel/swipe) at the bottom instead of crawling the whole history.
  function pageWanted() {
    return next && !historyStopped && (requested || preloading() ||
      ((category === 'all' || scrollIntent) && nearBottom()));
  }
  function chooseJob() {
    let visibleEntry, nextEntry;
    if (sort === 'arrival') for (const entry of entries) {
      if (!entry.matches || entry.state !== 'idle') continue;
      const proximity = distance(entry.row);
      if (proximity > PRELOAD_MARGIN) continue;
      if (!nextEntry || entry.arrival < nextEntry.arrival) nextEntry = entry;
      if (proximity === 0 && (!visibleEntry || entry.arrival < visibleEntry.arrival)) visibleEntry = entry;
    }
    if (visibleEntry) return {entry:visibleEntry};
    if (!pageLoading && pageWanted() && Date.now() - lastPageStart >= MIN_INTERVAL) return {page:true};
    if (nextEntry) return {entry:nextEntry};
    return null;
  }
  function schedule() {
    clearTimeout(timer);
    if (disposed || paused || activeLoads >= MAX_LOADS || document.visibilityState !== 'visible') return;
    if (chooseJob()) timer = setTimeout(runJobs, 0);
    else if (!pageLoading && pageWanted()) {
      timer = setTimeout(runJobs, Math.max(0, MIN_INTERVAL - (Date.now() - lastPageStart)));
    }
  }
  function createFrame(title) {
    const frame = document.createElement('iframe');
    frame.title = title;
    frame.style.cssText = 'width:100%;height:240px;border:0;display:block;visibility:hidden';
    frame.referrerPolicy = 'same-origin';
    return frame;
  }
  function loadDocument(frame, url, parent) {
    return new Promise((resolve,reject) => {
      let finished = false;
      const finish = error => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout); clearInterval(parsed);
        pending.delete(request);
        frame.onload = frame.onerror = null;
        if (error) reject(error); else resolve();
      };
      const timeout = setTimeout(() => finish(new Error('Page timed out.')), 25000);
      const request = {frame, cancel:() => finish(new Error('Page loading canceled.'))};
      pending.add(request);
      frame.onload = () => finish();
      frame.onerror = () => finish(new Error('Page could not load.'));
      // The load event also waits for images, ads and late scripts. The card's
      // markup is usable once parsed; later loads only resize the frame.
      const parsed = setInterval(() => {
        try {
          const doc = frame.contentDocument;
          if (doc && doc.URL !== 'about:blank' && (doc.readyState === 'interactive' || doc.readyState === 'complete')) finish();
        } catch { /* Not readable yet; load or the timeout decides. */ }
      }, 50);
      frame.src = url;
      parent.append(frame);
    });
  }
  function validateFrame(frame, url) {
    const doc = frame.contentDocument;
    if (!doc || !frame.contentWindow || !safePage(frame.contentWindow.location.href,url)) {
      throw new Error('Amazon needs sign-in, changed the filter, or blocked the embedded page.');
    }
    return doc;
  }
  function checkCurrent() {
    if (disposed) return false;
    if (!onStartPage()) { stopForNavigation(); return false; }
    return true;
  }
  function orderError(entry, error) {
    entry.view?.dispose(); entry.view = null;
    if (entry.frame) { entry.frame.onload = null; entry.frame.remove(); }
    entry.frame = null; entry.liveCard = null; entry.action = false; entry.state = 'error';
    shown(entry.note, true);
    entry.note.textContent = `Order ${entry.id}: ${error.message}`;
    shown(entry.retry, true, 'inline-block'); shown(entry.link, true, 'inline');
  }
  async function loadOrder(entry) {
    entry.state = 'loading';
    entry.note.textContent = `Loading order ${entry.id}…`;
    const frame = createFrame(`Amazon order ${entry.id}`);
    entry.frame = frame;
    try {
      await loadDocument(frame,entry.sourceUrl,entry.row);
      if (!checkCurrent()) { frame.remove(); return; }
      const doc = validateFrame(frame,entry.sourceUrl);
      const target = cards(doc).find(card => orderId(card) === entry.id);
      if (!target) throw new Error('This order is no longer on its source page. Open it on Amazon or reload order history.');
      entry.liveCard = target;
      const changed = () => { entry.dirty = true; refresh(); };
      entry.view = window.AOSFrameView.mount(frame,[target],changed, () => {
        const current = cards(doc).find(card => orderId(card) === entry.id);
        if (current) {
          if (current !== entry.liveCard) { entry.liveCard = current; entry.dirty = true; observeCards([entry], [current]); }
          return [current];
        }
        // A native action can replace/remove the card. Keep its result usable,
        // rather than isolating the now-missing card and hiding the confirmation.
        entry.action = true;
        entry.view?.dispose(); entry.view = null;
        frame.style.height = `${innerHeight}px`;
        return null;
      });
      observeCards([entry], [target]);
      entry.state = 'ready';
      for (const element of [entry.note, entry.retry, entry.link]) shown(element, false);
      entry.row.style.minHeight = '0';
      frame.style.visibility = 'visible';
      frame.onload = () => {
        // The mounted document finished loading its subresources.
        if (frame.contentDocument === doc) { entry.view?.refresh(); return; }
        // JS-driven native navigation stays functional inside its own document.
        // Do not destroy a native action page or replay its initiating action.
        entry.view?.dispose(); entry.view = null;
        entry.action = true;
        frame.style.height = `${innerHeight}px`;
        try {
          const actionDoc = frame.contentDocument;
          if (actionDoc) window.AOSFrameView.navigation(actionDoc);
        } catch { /* Cross-origin action pages remain native browsing contexts. */ }
      };
    } catch (error) {
      if (!disposed) orderError(entry,error);
      else frame.remove();
    }
  }
  async function loadPage() {
    const url = next, key = pageKey(url);
    requested = false;
    if (visited.has(key)) {
      historyStopped = true;
      render('Stopped: Amazon repeated a page. Use the normal page link to continue.');
      return;
    }
    const frame = createFrame(`Amazon orders, additional page ${loaded+1}`);
    try {
      await loadDocument(frame,url,stack);
      if (!checkCurrent()) { frame.remove(); return; }
      const doc = validateFrame(frame,url);
      const incoming = cards(doc);
      if (!incoming.length) throw new Error('No recognizable orders returned.');
      const upcoming = safeNext(doc,frame.contentWindow.location.href);
      const unique = [], batchIds = new Set();
      for (const card of incoming) {
        const id = orderId(card);
        if (!seen.has(id) && !batchIds.has(id)) { batchIds.add(id); unique.push(card); }
      }
      if (!unique.length) throw new Error('Amazon repeated orders; loading stopped.');
      const view = window.AOSFrameView.mount(frame,unique,refresh);
      sourceViews.set(frame,view);
      cleanups.push(() => view.dispose());
      frame.style.visibility = 'visible';
      frame.onload = () => {
        if (frame.contentDocument === doc) { view.refresh(); return; }
        stopForNavigation('An order action navigated inside a history page. Reload to continue.');
      };
      register(unique,frame,frame.contentWindow.location.href);
      batchIds.forEach(id => seen.add(id));
      visited.add(key); loaded++; next = upcoming;
      render();
    } catch (error) {
      frame.remove();
      if (!disposed) {
        paused = true; retryButton.hidden = false;
        render(`${error.message} Use Retry or the normal page link.`);
      }
    }
  }
  function runJobs() {
    if (disposed || paused || document.visibilityState !== 'visible' || !checkCurrent()) return;
    while (activeLoads < MAX_LOADS) {
      const job = chooseJob();
      if (!job) break;
      activeLoads++;
      if (job.page) {
        pageLoading = true; lastPageStart = Date.now(); scrollIntent = false;
        retryButton.hidden = true;
      }
      // loadOrder marks its entry loading synchronously, before picking another job.
      runJob(job);
    }
    applyCategory();
    schedule();
  }
  async function runJob(job) {
    try {
      if (job.entry) await loadOrder(job.entry);
      else await loadPage();
    } finally {
      activeLoads--;
      if (job.page) pageLoading = false;
      if (!disposed) { applyCategory(); schedule(); }
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    for (const request of pending) { request.cancel(); request.frame.remove(); }
    rowObserver.disconnect(); pageObserver.disconnect();
    cleanups.forEach(fn => fn());
    for (const entry of entries) entry.view?.dispose();
    for (const type of INTERACTION_END) document.removeEventListener(type,retryDeferred,true);
    window.removeEventListener('scroll',onScroll);
    window.removeEventListener('wheel',onGesture);
    window.removeEventListener('touchmove',onGesture);
    window.removeEventListener('resize',schedule);
    document.removeEventListener('visibilitychange',schedule);
  }
  function stopForNavigation(message = 'The filter or page changed. Reload to start scrolling this selection.') {
    dispose();
    render(message);
    pauseButton.hidden = retryButton.hidden = fallback.hidden = true;
  }
  let scrollQueued = false, scrollIntent = false;
  function onScroll() {
    if (scrollQueued) return;
    scrollQueued = true;
    window.requestAnimationFrame(() => {
      scrollQueued = false;
      if (!disposed && next && nearBottom()) scrollIntent = true;
      schedule();
    });
  }
  // A page already scrolled to its end emits no scroll events; downward wheel and
  // touch gestures there still express "show more".
  function onGesture(event) { if (event.type !== 'wheel' || event.deltaY > 0) onScroll(); }
  const rowObserver = new IntersectionObserver(schedule,{rootMargin:`${PRELOAD_MARGIN}px`});
  const pageObserver = new IntersectionObserver(schedule,{rootMargin:'700px'});
  pageObserver.observe(host);
  categorySelect.onchange = () => {
    category = categorySelect.value; preloadDefault = false; requested = false; scrollIntent = false;
    applyCategory(true); render(); schedule();
  };
  sortSelect.onchange = () => { sort = sortSelect.value; applyCategory(true); schedule(); };
  loadMore.onclick = () => { requested = true; schedule(); };
  pauseButton.onclick = () => { paused = !paused; render(paused ? 'Automatic loading paused.' : undefined); schedule(); };
  retryButton.onclick = () => { paused = false; requested = true; retryButton.hidden = true; render(); schedule(); };
  for (const type of INTERACTION_END) document.addEventListener(type,retryDeferred,true);
  window.addEventListener('scroll',onScroll,{passive:true});
  window.addEventListener('wheel',onGesture,{passive:true});
  window.addEventListener('touchmove',onGesture,{passive:true});
  window.addEventListener('resize',schedule);
  document.addEventListener('visibilitychange',schedule);
  window.addEventListener('popstate',() => { if (!onStartPage()) stopForNavigation(); });
  window.addEventListener('pagehide',dispose,{once:true});
  document.addEventListener('change',event => {
    if (event.target.matches('select[name="orderFilter"], #orderFilter, select[name="timeFilter"]')) stopForNavigation();
  },true);
  register(initial);
  render(); schedule();
})();
