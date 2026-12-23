# Changelog

## 1.6.0 — release candidate

- Page-1 orders are no longer loaded again inside embedded copies of the page. Chrome's `moveBefore()` moves Amazon's own cards into sorted rows and back for Original order, keeping handlers, menus, form text and focus.
- Embedded cards from discovered pages appear when their document is parsed instead of after the full load event; the later load only resizes the frame.
- Focus or an open Amazon popover in a moved card defers reordering, which resumes when focus leaves or the popup closes.
- Synthetic benchmark vs 1.5.0 (400ms per document): first screen 983/1421/1412 → 569/571/577 ms for 10/25/50 orders; total requests 11/28/55 → 1/18/45.

No new permissions, storage, dependencies, or services. Live Amazon acceptance remains pending, including moved-card styling.

## 1.5.0 — release candidate

- Scrolling to the bottom now discovers more history in every category, not only All orders. Filtered categories discover one page per scroll, downward wheel, or swipe at the bottom, so a short list whose bottom is always visible never crawls the whole history unattended. All orders keeps its continuous near-bottom discovery.
- The 1.8-second discovery interval, four-load cap, Pause, hidden-tab, and repeated-page protections apply unchanged. **Load next page** remains available.
- Status text says "Scroll to the bottom for more." once startup discovery finishes.

No new permissions, storage, dependencies, or services.

## 1.4.1 — release candidate

- Keep loading when the URL changes only by fragment (`#` links) or Amazon `ref=` rewrites; back/forward to a different history page still stops the loader.
- **Open on Amazon** on a failed card now opens that order's details page instead of its source history page.
- Observe replacement order cards, so status changes after Amazon swaps a card still update its category and arrival position.
- Re-parse status headings only for cards that changed, the filter/sort changed, or the day rolled over.
- Coalesce scroll handling to one scheduling pass per animation frame.
- Status live regions are rewritten only when their text changes; per-row loading notes are no longer live regions.

No new permissions, storage, dependencies, or services. Live Amazon acceptance and publication remain pending.

## 1.4.0 — release candidate

- Load sorted native order cards only when visible or within 700 pixels of the viewport; defer distant rows until approached.
- Preserve three-page startup discovery, arrival sorting across all discovered matches, visible-card priority, the four-load cap, and the 1.8-second discovery interval.
- Keep ready and in-flight frames intact when scrolling away. Reconsider waiting rows after scrolling, resizing, filtering, sorting, and status updates.
- Distinguish discovered matching orders from ready native cards in status text.
- Add boundary, deferred-loading, and rescheduling regressions plus a controlled installed-package comparison against 1.3.4.

No new permissions, storage, dependencies, or external services. Loading every card still incurs the same document requests. Live Amazon acceptance and publication remain pending.

## 1.3.4 — release candidate

- Share heading classification between category filtering and arrival-date parsing, removing temporary per-heading card objects and sets.
- Parse each order link URL once and reuse fixed status/date expressions and month/weekday lookup arrays.
- Collect source frames and unmatched entries during filtering instead of scanning the order list again.
- Preserve matching and date rules, arrival sorting, three-page startup loading, request timing/concurrency, and native iframe state.

These are local efficiency cleanups; no measured speed or memory improvement is claimed. No added permissions, caches, storage, or services. Live Amazon acceptance and publication remain pending.

## 1.3.3 — release candidate

- Include bottom margins and borders when sizing embedded order cards, retaining expansion and shrinking after content changes.
- Add regression coverage and detailed browser-layout failure diagnostics.
- Correct the browser test's Enter-key simulation so native form submission is exercised.
- Add extension icons, release packaging, installed-package verification, and publication/QC/launch documentation.

No additional extension permissions, telemetry, or persistent order storage. Live Amazon acceptance and store publication are pending.

## 1.3.2

Normalize embedded history-page width constraints and frame-level scrollbars; resize after image loads; hide filtered rows and completed loading controls despite conflicting page styles.

## 1.3.1

Load matching discovered cards without scrolling, with up to four concurrent document loads, visible-card priority, and retained native frame state.

## 1.3.0

Use live Amazon document frames for sorted orders, preserving native controls, menus, forms, and navigation.
