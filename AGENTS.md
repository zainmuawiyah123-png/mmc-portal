# Project notes

freecode reads this file before every change. Add anything it should always remember about this project.

## MMC portal (mirror of github.com/zainmuawiyah123-png/mmc-portal)

- Stack: Express + better-sqlite3 + vanilla HTML in `webpages/technical-proposal-kit_v5/`. Server lives in `server/`; run tests from there.
- Local dev install needs `npm install-scripts approve better-sqlite3 --yes` in `server/` before `npm ci` binaries are usable.
- GAM (أمانة عمّان) is now a **live** source: `server/src/lib/gam-live-sync.js` reads the official ASP.NET list, posts `__doPostBack` per row to get the detail page, and stores the real closing date/time, fees, bond, qualifications and official document links. Admin route: `POST /api/opportunities/admin/sync/amman`.
- The curated GAM snapshot (`gam-curated-sync.js`) is a fallback only, with `skipExistingLive` so it never overwrites live records. `syncGAMCurated` must stay synchronous — tests call it directly.
- Several official Jordanian hosts (JEPCO, SEPCO, JPPMC, MEMR, EMRC, MOEHRD) time out from this VM's network; `fetchHtml` now tries IPv4 then automatic address-family and reports both failures in Arabic. This is a network block, not a parser bug.
- Do not claim hosted deployments were updated until the change is pushed and Render redeploys.
- Document downloads verified byte-for-byte through MMC: GAM PDF (5 MB), APC PDF (63 KB), JPRC PDF (284 KB), JPMC image. NEPCO publishes no attachment (notice text only), and FreeTender/AusTender/VendorPanel/World Bank records carry no attachments.
- `ted.europa.eu` answers every non-browser request with an AWS WAF challenge (`x-amzn-waf-action: challenge`, HTTP 202 + HTML), even with cookies/Referer, so TED PDFs cannot be relayed server-side. This is upstream, not a code bug.
- Product decision: downloads must stay inside MMC. A blocked TED download renders `downloadFailurePage` (HTML + the official `details.officialNoticeUrl` link); the route must **not** redirect to the upstream TED URL. Anonymous requests still get 402.
- `project-finance-ui.test.js` and `download-failure-page.test.js` both assert that the route contains no TED 302 handoff and still renders the failure page with the official link.
- Keep the HEAD pre-check and navigation download in `tender-opportunities/index.html`; `project-finance-ui.test.js` forbids `response.blob()`/`createObjectURL` there.
- HEAD preflight exists on **both** download paths (`/api/public/contractor/...` and `/api/opportunities/...`). Both must stay metadata-only: no upstream fetch, no storage write, no audit row, no trial consumption. Without an explicit `router.head` on the subscriber route, Express reuses the GET handler and fetches/stores/audits on a mere preflight (`tests/download-head-preflight.test.js`).
- `downloadFailurePage(err, documentUrl, noticeUrl)` links the blocked file's official document URL first and the notice page second. No automatic redirect to any upstream source; the only `res.redirect` in the codebase is demo SSO.
