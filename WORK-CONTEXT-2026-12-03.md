# حالة العمل — 2026-12-03

- Production service: https://mmc-portal-1.onrender.com/
- Render dashboard: https://dashboard.render.com/web/srv-dbh1enou01pc73b9v1n0
- GitHub repo: https://github.com/zainmuawiyah123-png/mmc-portal
- Current production deploy after this task: commit `8dc9308` — `Expose Iraq and Egypt tender sources`; Render status: Deploy succeeded / Live, duration 42.8s.
- Previous production commit: `e8d11e5` — `Expand Jordan and Egypt official tender feeds`.
- Scheduler log from e8d11e5: opportunity sync scheduled `15 */6 * * *` Asia/Riyadh. Iraq source `iraq-itp` succeeded with 20 records; Egypt source `egypt-eoneps` succeeded with 1 added; Jordan public aggregation succeeded partially with 29 records and 5 failed official endpoints: `jepco`, `sepco` (503), `jppmc`, `memr`, `emrc`. Other Jordan sources such as `jordan_bromine` and `mwi` succeeded.
- Code changes in 8dc9308:
  - Added Iraq (`IQ`) country filter to `webpages/technical-proposal-kit_v5/tender-opportunities/index.html`.
  - Added source filters `iraq-itp` and `egypt-eoneps`.
  - Added admin buttons and handlers for manual Iraq/Egypt sync using existing API endpoints.
  - Added Iraq/Egypt and Jordan source keys to `connectedSources` in `server/src/routes/opportunities.js`.
  - Added source labels for sync history.
- Verification: targeted Node tests for Iraq, Egypt, public Egypt, and scheduler: 15 passed, 0 failed. Live HTML HTTP 200; live page contains IQ filter, Iraq/Egypt source options, and admin sync buttons.
- Official source URLs in code: `https://itp.iq/BUSINESS/tenders`, `https://www.eps-gags.gov.eg/eb/operation/moveAnoncemtSuplrList.do?subMenuId=EB01030700`, and Jordan sources in `server/src/lib/jordan-public-sources-sync.js`.
- Note: payment warning is shown in Render dashboard, unrelated to this code change; it may affect account access but did not block deployment.
