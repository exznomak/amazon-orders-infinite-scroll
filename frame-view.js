/* Native Amazon documents: keep handlers, ancestry, and portal containers intact. */
(() => {
  'use strict';
  const PORTALS = 'dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], [popover], .a-popover, .a-popover-wrapper, .a-popover-modal, .a-modal-scroller, .a-popover-backdrop';
  const MODALS = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"], .a-popover-modal, .a-modal-scroller';
  const CARD = '.order-card, .order, [data-order-id]';
  const visible = node => {
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    return style.display !== 'none' && style.visibility !== 'hidden' && node.getClientRects().length > 0;
  };
  function navigation(doc) {
    for (const link of doc.querySelectorAll('a[href], area[href]')) {
      const href = link.getAttribute('href');
      if (!href || href.startsWith('#') || link.hasAttribute('target') || link.hasAttribute('download')) continue;
      try {
        const url = new URL(href, doc.baseURI);
        if (url.protocol === 'https:' || url.protocol === 'http:') link.setAttribute('target', '_top');
      } catch { /* Leave non-navigable native controls alone. */ }
    }
    for (const form of doc.forms) if (!form.hasAttribute('target')) form.setAttribute('target', '_top');
  }
  function mount(frame, pageCards, onChange = () => {}, locate = null) {
    const doc = frame.contentDocument;
    const hidden = new Map();
    const normalized = new Map();
    const style = doc.createElement('style');
    style.textContent = 'html,body{background:transparent!important}';
    doc.head.append(style);
    let raf, active = true, portals = [], pendingChange = false;
    function setStyle(node, name, value, originals) {
      if (node.style.getPropertyValue(name) === value && node.style.getPropertyPriority(name) === 'important') return;
      if (!originals.has(node)) originals.set(node, new Map());
      const properties = originals.get(node);
      if (!properties.has(name)) properties.set(name, [node.style.getPropertyValue(name), node.style.getPropertyPriority(name)]);
      node.style.setProperty(name, value, 'important');
    }
    function restore(node, properties) {
      for (const [name, [value, priority]] of properties) {
        if (value) node.style.setProperty(name, value, priority);
        else node.style.removeProperty(name);
      }
    }
    function isolate() {
      portals = [...doc.querySelectorAll(PORTALS)].filter(node => {
        const card = node.closest(CARD);
        return !card || pageCards.some(target => target.contains(node));
      });
      const roots = new Set([...pageCards, ...portals]);
      const keep = new Set([doc.body]);
      for (const root of roots) for (let node = root; node && node !== doc.body; node = node.parentElement) keep.add(node);
      const unwanted = new Set();
      for (const node of keep) {
        if ([...roots].some(root => root.contains(node))) continue;
        for (const child of node.children) {
          if (!keep.has(child) && !['SCRIPT', 'STYLE', 'LINK'].includes(child.tagName)) unwanted.add(child);
        }
        for (const property of ['min-height', 'margin-top', 'padding-top']) setStyle(node, property, '0px', normalized);
      }
      for (const [node, properties] of hidden) {
        if (!unwanted.has(node)) { restore(node, properties); hidden.delete(node); }
      }
      for (const node of unwanted) setStyle(node, 'display', 'none', hidden);
      // Amazon's full-page minimum widths and scroll containers do not fit an
      // embedded card. Normalize only the card and its ancestry, not controls
      // or popup interiors, which retain their native layouts and scrolling.
      const containers = new Set([doc.documentElement, doc.body]);
      for (const card of pageCards) {
        for (let node = card; node && node !== doc.body; node = node.parentElement) containers.add(node);
      }
      for (const node of containers) {
        for (const [name, value] of Object.entries({
          'box-sizing':'border-box', 'width':'auto', 'min-width':'0px', 'max-width':'100%',
          'height':'auto', 'min-height':'0px', 'max-height':'none',
          'overflow-x':node === doc.documentElement || node === doc.body ? 'hidden' : 'visible',
          'overflow-y':node === doc.documentElement || node === doc.body ? 'hidden' : 'visible'
        })) setStyle(node, name, value, normalized);
        if (!pageCards.includes(node)) {
          for (const name of ['margin-left', 'margin-right', 'padding-left', 'padding-right']) setStyle(node, name, '0px', normalized);
        }
      }
      navigation(doc);
    }
    function modalOpen() { return portals.some(node => node.matches(MODALS) && visible(node)); }
    function interacting() {
      const focused = doc.activeElement;
      return (document.activeElement === frame && focused && focused !== doc.body && focused !== doc.documentElement) ||
        portals.some(visible);
    }
    function update() {
      raf = null;
      if (!active || !frame.isConnected) return;
      if (locate) {
        const current = locate();
        if (current === null) return; // Native action replaced the order's content.
        if (current.length) pageCards = current;
      }
      isolate();
      if (frame.getClientRects().length) {
        const scroll = doc.defaultView.scrollY;
        const pixels = value => parseFloat(value) || 0;
        let bottom = Math.max(1, ...pageCards.map(card => card.getBoundingClientRect().bottom + scroll +
          Math.max(0, pixels(doc.defaultView.getComputedStyle(card).marginBottom))));
        // Fixed overlays are sized against the iframe viewport. Feeding their
        // bottom edge back into that viewport would make it grow every pass.
        const viewportOverlay = modalOpen() || portals.some(portal => visible(portal) &&
          !portal.matches('.a-popover-backdrop') && doc.defaultView.getComputedStyle(portal).position === 'fixed');
        if (!viewportOverlay) for (const card of pageCards) {
          // Include overflowing/floated card content without measuring the
          // viewport-sized document scrollHeight (which prevents shrinking).
          const rect = card.getBoundingClientRect();
          const computed = doc.defaultView.getComputedStyle(card);
          // scrollHeight includes padding but excludes borders and margins.
          bottom = Math.max(bottom, rect.top + scroll + (card.scrollHeight || 0) +
            pixels(computed.borderTopWidth) + pixels(computed.borderBottomWidth) +
            Math.max(0, pixels(computed.marginBottom)));
        }
        if (viewportOverlay) bottom = Math.max(bottom, window.innerHeight);
        else for (const portal of portals) {
          if (visible(portal) && !portal.matches('.a-popover-backdrop')) {
            const rect = portal.getBoundingClientRect();
            bottom = Math.max(bottom, rect.bottom + (doc.defaultView.getComputedStyle(portal).position === 'fixed' ? 0 : scroll));
          }
        }
        const height = `${Math.ceil(bottom) + (viewportOverlay ? 0 : 4)}px`;
        if (frame.style.height !== height) frame.style.height = height;
      }
      if (pendingChange) { pendingChange = false; onChange(); }
    }
    function refresh(changed = false) {
      if (!active) return;
      pendingChange ||= changed;
      if (raf == null) raf = window.requestAnimationFrame(update);
    }
    const observer = new MutationObserver(records => {
      // Our own layout changes can trigger one extra pass, which settles because
      // style/target writes are idempotent. They must not trigger resort loops.
      const meaningful = records.some(record => record.type !== 'attributes' ||
        !['style', 'target'].includes(record.attributeName));
      refresh(meaningful || records.some(record => portals.some(node => node === record.target || node.contains(record.target))));
    });
    observer.observe(doc.body, {subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'open', 'aria-hidden', 'aria-expanded', 'href', 'target']});
    const resize = new ResizeObserver(() => refresh());
    resize.observe(doc.body);
    const focusChanged = () => refresh(true);
    const contentLoaded = () => refresh();
    doc.addEventListener('load', contentLoaded, true);
    doc.addEventListener('focusin', focusChanged);
    doc.addEventListener('focusout', focusChanged);
    doc.addEventListener('toggle', focusChanged, true);
    window.addEventListener('resize', focusChanged);
    update();
    doc.defaultView.scrollTo(0, 0);
    return {refresh, interacting, dispose() {
      active = false;
      window.cancelAnimationFrame(raf);
      observer.disconnect(); resize.disconnect();
      doc.removeEventListener('focusin', focusChanged);
      doc.removeEventListener('focusout', focusChanged);
      doc.removeEventListener('toggle', focusChanged, true);
      doc.removeEventListener('load', contentLoaded, true);
      window.removeEventListener('resize', focusChanged);
      style.remove();
      for (const [node, properties] of hidden) restore(node, properties);
      for (const [node, properties] of normalized) restore(node, properties);
    }};
  }
  window.AOSFrameView = {mount, navigation};
})();
