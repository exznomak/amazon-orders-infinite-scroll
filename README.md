# Amazon Orders Scroll

A Chrome extension for your Amazon order list. Instead of clicking through pages, you scroll. You can also sort by what
arrives first and show only the orders you want, such as **Arriving** or **Returns**.

It works on **amazon.com (US) in English**. It does not work on other Amazon countries or on Amazon Business.

> **Beta.** The automated tests use made-up pages. This release has not been fully checked on a live Amazon account.

## Install

You need Chrome 133 or newer on a computer. It does not work on phones.

1. On this page click the green **Code** button, then **Download ZIP**.
2. Unzip the file and move the folder somewhere you will keep it, such as Documents. If you delete it later, the
   extension stops working.
3. In Chrome type `chrome://extensions` in the address bar and press Enter.
4. Turn on **Developer mode** at the top right.
5. Click **Load unpacked** and pick the folder that has `manifest.json` in it.

"Amazon Orders Scroll" is now in the list. Chrome may remind you sometimes that Developer mode is on. That is normal for
extensions that do not come from the Chrome Web Store.

## Use it

1. Go to [Returns & Orders](https://www.amazon.com/your-orders/orders) on Amazon and sign in as usual. If the page was
   already open, reload it.
2. A bar appears above your orders. It starts with **Arriving**, sorted by **Arrival soonest**.
3. Scroll down. More orders load by themselves.

| To do this | Use |
|---|---|
| See everything | **All orders** |
| See only some orders | **Arriving**, **Delivered**, **Canceled**, **Returns** or **Other / unknown** |
| Get Amazon's own order back | **Original order** |
| Load more now | **Load next page** |
| Stop loading | **Pause** |

The buttons on each order are still Amazon's own. The extension never buys, returns or cancels anything for you.

## Good to know

- Counts and sorting cover only the orders loaded so far. Scroll or press **Load next page** for older ones.
- Many loaded orders use a lot of memory. Reload the page to free it.
- It sends your orders nowhere and saves nothing. There is no tracking.

## Problems

| What you see | What to do |
|---|---|
| No bar above the orders | Reload the page. Check that you are on amazon.com and that the extension is on in `chrome://extensions`. |
| Chrome says the manifest is missing | Pick the folder inside the unzipped folder, the one with `manifest.json` |
| "No arriving orders found in discovered pages." | Nothing is on its way in the loaded pages. Choose **All orders** or load more. |
| One order does not load | Press **Retry order** or **Open on Amazon** |
| Loading stopped with an error | Press **Retry**. If it asks for a refresh, reload the page. |

If something still looks wrong, [open an issue](../../issues). Do not post your name, address or order numbers.

## Update or remove

**Update:** download the ZIP again, replace the files in your folder, and click the round arrow on the extension in
`chrome://extensions`.

**Remove:** click **Remove** in `chrome://extensions`, then delete the folder.

## More

[Technical details and tests](docs/DETAILS.md), [changes](CHANGELOG.md). MIT license, see [LICENSE](LICENSE). Not
affiliated with or endorsed by Amazon.
