# Amazon Orders Scroll 1.6.0

> **Beta.** The automated tests use made-up pages. This release has not been fully checked on a live Amazon account.

Chrome Manifest V3 extension for **amazon.com (US)** order history. Requires **Chrome 133 or newer**. No build step, dependencies, tracking, external services, or stored order data.

## Install or update

1. Keep this folder in a permanent location.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Choose **Load unpacked**, selecting the folder containing `manifest.json`. For an existing installation, click its **Reload** button instead.
4. Refresh Amazon's **Returns & Orders** page. Start on page 1 of your desired time filter to include its first three pages.

The manifest loads both `frame-view.js` and `content.js`; keep both files in the folder.

Version 1.6.0 shows page-1 orders instantly by moving Amazon's own cards into sorted position instead of loading a copy of the page for each, and reveals embedded cards as soon as their markup is parsed. Version 1.4.0 deferred distant native order cards. Category and arrival-date rules, history discovery, and native controls are preserved.

## Behavior

- Starts with **Arriving** and **Arrival soonest** selected, discovering up to two additional history pages.
- Sorts across discovered orders, using the earliest recognized arrival for mixed shipments. Recognizes today, tomorrow, English weekdays and month/day dates. Unknown estimates go last; equal dates retain discovery order. Date ranges use their first date; time windows within a day do not affect sorting.
- Categories include All orders, Arriving, Delivered, Canceled, Returns, and Other / unknown. Entire orders are displayed, so mixed shipments can match multiple categories.
- Counts, sorting, and filters cover discovered orders only. Scrolling to the bottom discovers more history automatically: All orders keeps discovering while you are near the bottom; other categories discover one page per scroll, wheel or swipe at the bottom, so a short filtered list never crawls your whole history on its own. **Load next page** discovers one more page on demand.
- **Original order** shows the original page layout and appended history pages.
- **Pause** prevents new requests. Already loaded controls remain usable, and in-flight requests may finish. Hidden tabs also prevent new requests.
- Nonmatching orders and their loading placeholders are fully hidden. If no discovered orders match Arriving, the category bar says **No arriving orders found in discovered pages.** You can still discover more pages when available.

## Native controls in sorted orders

Version 1.3.0 replaces the inactive sorted previews and tracking-only workaround. Each sorted order is shown in a live Amazon document frame that loads its source history page and isolates the matching order. The card retains its native scripts, event handlers, forms, attributes, and DOM ancestry. Links, buttons, invoice menus, and other actions use Amazon's own controls; the extension does not replay clicks or submit actions on your behalf.

Version 1.4.0 loads matching sorted cards only when visible or within **700 pixels** of the viewport, above or below it. Distant rows remain lightweight placeholders; all discovered matches are still sorted immediately. Up to four documents load at once. Visible cards have priority, followed by eligible history discovery, then nearby cards in arrival order. History discovery shares that limit, follows one page at a time, and retains at least 1.8 seconds between discovery starts. Order-card loads have no added delay. Scroll, resize, sorting, and category/status changes reconsider which rows are near enough. Counts distinguish discovered matches from native cards that are ready. Original order keeps its existing page-based behavior.

Since 1.6.0, orders that are already on the page you opened are not embedded at all: Chrome's state-preserving `moveBefore()` moves the page's own card into its sorted row (and back to its original slot for Original order), keeping its handlers, menus, form text, and focus. Orders from discovered pages are embedded as above. Embedded cards appear once their document is parsed (`DOMContentLoaded`) rather than after every image, ad, and late script finishes; the later load only resizes the frame. Moved page cards keep Amazon's styling through the page's own class rules; layouts that depend on a card's exact parent element are a live-QC item.

**This costs additional page loads and memory.** Each sorted order from a discovered page loads its source page separately from history discovery. Loaded frames remain in memory when scrolled away, filtered out, or switched to Original order, preserving interaction state. They are released when the page is closed or reloaded. Deferring distant cards reduces startup document requests, but browsing every card eventually makes the same requests and retains the same documents. Large histories can use substantial memory; this is the tradeoff for preserving native controls across globally sorted pages.

Connected rows are reordered with Chrome's state-preserving `moveBefore()` API, keeping iframe state and logical keyboard order. Automatic reordering waits while a visible card has keyboard focus or an open menu/dialog (for moved page cards: focus inside the card or an open Amazon popover/modal), and resumes when focus leaves or the popup closes. Existing and newly created popup containers are preserved; frames expand for popovers and dialogs. Native scripted navigation or replacement of the card keeps the resulting action content usable in the frame. Normal links/forms default to top-level navigation, while explicit targets, downloads, and fragment links are preserved.

Version 1.3.2 removes embedded history-page width constraints and frame-level scrollbars. Card frames expand to fit their content, including images loaded later, while native menus and dialogs retain their own scrolling. Visibility rules for extension-owned rows and loading controls override conflicting Amazon styles.

## Errors and limits

- Per-order loading failures show **Retry order** and **Open on Amazon**, which opens that order's details page. Missing orders, sign-in responses, filter-changing redirects, and blocked embedding never silently show another order.
- Discovery failures pause loading and offer **Retry** plus the normal next-page link. There is no automatic retry loop.
- Deduplication uses order IDs. Canonical URLs prevent referral-link pagination loops. The loader follows Amazon's actual Next links without crossing active history filters.
- Changing Amazon's year/time filter normally navigates to a fresh history. If it changes without navigation, loading stops and requests a refresh. Fragment links and Amazon referral (`ref=`) URL rewrites are not treated as page changes.
- Other Amazon countries, the separate Business Orders UI, and unrecognized/non-English status markup are not supported.
- The extension cannot override Amazon's embedding restrictions. Amazon markup, behavior, or session restrictions may require updates.

## Verification

Run the dependency-free local tests (Node 18+):

```sh
node tests/test.cjs
node tests/frame-view.cjs
```

The first suite checks dates, categories, discovery, concurrent loading, cancellation, retries, discovery rate limits, deferred order loading and its 700px boundaries, state retention, and deferred reordering using simulated DOM objects. Concurrent tests hold requests open to verify the four-load cap, independent completion, slot refilling, and cancellation of every pending request. The second tests native-document isolation, popup preservation, sizing, navigation targets, and cleanup. These tests do not prove live Amazon compatibility.

A separate browser suite uses real Chrome with intercepted, synthetic Amazon-shaped pages. It uses an isolated script world, native page scripts, trusted mouse/keyboard input, forms, static menus, and dynamically created dialogs. It checks iframe state across sorting/filtering, navigation targets, deferring distant cards until approached and loading them as you scroll, and sizing at different viewport widths with conflicting page styles and delayed image loading. **It never connects to a real Amazon account.**

```sh
CHROMIUM=/usr/bin/google-chrome node tests/browser.cjs
```

The browser suite requires Node 18+ and a Chrome 133+ environment that permits launching Chrome and its DevTools pipe. **The 67 main tests, 11 frame-view tests, and real-Chrome synthetic browser suite passed for 1.6.0. Live Amazon compatibility remains unverified.** Synthetic pages do not prove that current Amazon markup, native actions, or session restrictions work with this release.

### Live acceptance checklist

- Confirm initial and appended orders sort globally without duplicate orders.
- Confirm cards have no internal scrollbars or clipped controls when resizing the window. Confirm filtered-out orders leave no waiting placeholders or blank rows.
- Click product, order-details, and tracking links, including keyboard and Ctrl/Cmd-click use.
- Open and close Invoice menus and available return/reorder entry points without completing purchases or modifying orders.
- Confirm popup content remains visible and accessible; test a dynamically opened dialog.
- Enter non-sensitive text in a native input; verify sorting/filtering does not reload its frame or lose text. Confirm active interactions prevent automatic movement.
- Confirm visible and nearby cards load; distant cards wait until approached. Check that discovery/counts cover three pages even before every native card is ready. Confirm Pause, Resume, and Retry and check memory use on the histories you normally browse.
- Verify that changing Amazon's history filter stops the previous loader.

## Maintain

Card/status/Next selectors are in `content.js`; native-frame isolation and popup selectors are in `frame-view.js`. `diagnostics.js` is an optional read-only DevTools helper. Reload the extension and refresh Orders after editing.

Disable or Remove the extension from `chrome://extensions`, then refresh Amazon to uninstall. No stored order data or account changes need cleanup.

## License

MIT, see [LICENSE](LICENSE). Not affiliated with or endorsed by Amazon.
