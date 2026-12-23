// Paste into DevTools Console on the signed-in Orders page.
// Read-only: no requests, cookies, order IDs, order text, or full URLs collected.
(() => {
  const selectors = ['.order-card', '.order', '[data-order-id]',
    '.a-pagination', '.s-pagination-container',
    '.a-pagination .a-last:not(.a-disabled) a[href]',
    'a.s-pagination-next:not(.s-pagination-disabled)[href]', 'a[rel="next"][href]'];
  const host = document.getElementById('aos-controls');
  const report = {
    host: location.hostname,
    path: location.pathname.replace(/\/ref=[^/]*$/, ''),
    queryKeys: [...new Set(new URL(location.href).searchParams.keys())],
    topFrame: window === window.top,
    selectors: Object.fromEntries(selectors.map(s => [s, document.querySelectorAll(s).length])),
    extensionStatus: host?.shadowRoot?.querySelector('[role="status"]')?.textContent || null,
    frames: [...document.querySelectorAll('#aos-pages iframe')].map(frame => {
      try {
        return {accessible: !!frame.contentDocument,
          path: frame.contentWindow.location.pathname.replace(/\/ref=[^/]*$/, ''),
          cards: frame.contentDocument?.querySelectorAll('.order-card, .order, [data-order-id]').length,
          height: frame.getBoundingClientRect().height};
      } catch { return {accessible: false}; }
    })
  };
  console.log(JSON.stringify(report, null, 2));
})();
