# Project notes

freecode reads this file before every change. Add anything it should always remember about this project.

## MMC portal (mirror of github.com/zainmuawiyah123-png/mmc-portal)

- Stack: Express + better-sqlite3 + vanilla HTML in `webpages/technical-proposal-kit_v5/`. Server lives in `server/`; run tests from there.
- Local dev install needs `npm install-scripts approve better-sqlite3 --yes` in `server/` before `npm ci` binaries are usable.
- GAM (أمانة عمّان) is now a **live** source: `server/src/lib/gam-live-sync.js` reads the official ASP.NET list, posts `__doPostBack` per row to get the detail page, and stores the real closing date/time, fees, bond, qualifications and official document links. Admin route: `POST /api/opportunities/admin/sync/amman`.
- The curated GAM snapshot (`gam-curated-sync.js`) is a fallback only, with `skipExistingLive` so it never overwrites live records. `syncGAMCurated` must stay synchronous — tests call it directly.
- Several official Jordanian hosts (JEPCO, SEPCO, JPPMC, MEMR, EMRC, MOEHRD) time out from this VM's network; `fetchHtml` now tries IPv4 then automatic address-family and reports both failures in Arabic. This is a network block, not a parser bug.
- Do not claim hosted deployments were updated until the change is pushed and Render redeploys.
