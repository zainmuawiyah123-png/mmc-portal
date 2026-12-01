# MOMP integration isolation review (2026-12-01)

## Scope and safety
This review is based on `main` and `fix/egypt-momp-document-access`.
No production service, production database, R2 bucket, environment variable, or deployment was changed.
This branch is based directly on `main` and is intended for isolated follow-up work only.

## Findings
- Production already has a shared public-document downloader in `server/src/lib/public-tender-documents.js`. It validates source host, HTTPS, redirects, response MIME, maximum size, and PDF signature, then the opportunities route may cache the fetched bytes through the configured storage driver.
- The candidate branch adds `egypt-momp` to the shared downloader host allowlist. This is a small shared-code change, but it expands which external host the production document route will trust if deployed.
- `egypt-momp-documents.js` parses anchor tags from a supplied MOMP detail-page HTML string. It does not fetch tender listings or detail pages, handle JavaScript-driven links, or establish that the extracted URLs work.
- `egypt-momp-sync.js` validates already-prepared rows and persists them transactionally to the shared `tender_opportunities` and `tender_opportunity_public_documents` tables. It is not a source crawler/fetcher.
- The MOMP tests use fixture HTML, mocked fetch responses, and a temporary SQLite database. They do not prove live access to the ministry portal or a real ministry PDF.
- The candidate branch is divergent from `main` (43 commits ahead, 1 behind) and also changes the general scheduler, opportunities routes, app config, package scripts, and includes a separate EONEPS adapter. It must not be merged wholesale for MOMP.
- The candidate scheduler contains an EONEPS job, not a MOMP job. Do not infer that MOMP ingestion is scheduled.

## Required work before any production proposal
1. Implement a MOMP-only fetch adapter that discovers public listing rows, follows only verified official detail URLs, and returns normalized rows. Do not guess undocumented endpoints.
2. Confirm current official hostnames and any attachment subdomains from observed ministry responses. Keep the allowlist exact and narrow.
3. Test against saved, sanitized HTML fixtures from the actual listing and detail pages.
4. Test redirects, HTML/login responses, content-length and streamed-size limits, MIME mismatch, PDF signature, duplicate links, malformed links, and external-host redirects with mocked responses.
5. Run the importer only against a disposable test database with the production schema. Verify idempotency, collision rollback, and that failures do not affect other source jobs.
6. Obtain at least one successful live fetch of a real publicly accessible MOMP PDF and verify its PDF signature and checksum before claiming document support.
7. Keep MOMP manual/opt-in initially. Do not modify the general scheduler or use an Egypt-only mode that can suppress other countries' feeds.
8. Only after review and explicit approval should a narrowly scoped PR be considered. No automatic merge or production deploy.

## Current decision
Not production-ready. The parser, persistence adapter, allowlist test, and mocked PDF test are useful groundwork, but they do not yet establish a working live MOMP tender importer.
