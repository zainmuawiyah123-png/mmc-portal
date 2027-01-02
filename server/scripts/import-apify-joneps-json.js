'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { normalizeApifyDataset } = require('./apify-joneps-normalizer');

async function main() {
  const inputPath = process.argv[2];
  if (!inputPath) throw new Error('Usage: node scripts/import-apify-joneps-json.js <path-to-apify-export.json>');
  const portalUrl = String(process.env.PORTAL_URL || '').replace(/\/+$/, '');
  const allowedPortalUrls = new Set([
    'https://mmc-portal-preview.onrender.com',
    'https://mmc-apify-joneps-test.onrender.com'
  ]);
  if (!allowedPortalUrls.has(portalUrl)) {
    throw new Error('Safety stop: PORTAL_URL must be an explicitly approved MMC test URL. Production is not supported by this importer.');
  }
  const token = String(process.env.PREVIEW_INGEST_TOKEN || '');
  if (!token) throw new Error('PREVIEW_INGEST_TOKEN is required in the local environment; it must match the secret configured only on the selected Render test service. Do not put it in the JSON file or source code.');
  const raw = JSON.parse(fs.readFileSync(path.resolve(inputPath), 'utf8'));
  const items = Array.isArray(raw) ? raw : (Array.isArray(raw.items) ? raw.items : null);
  if (!items) throw new Error('JSON must be an array of Apify items (or an object with an items array).');
  const { records, rejected } = normalizeApifyDataset(items);
  if (!records.length) throw new Error('No valid JONEPS records remain after validation; nothing was sent.');
  let added = 0, updated = 0, received = 0;
  for (let i = 0; i < records.length; i += 100) {
    const response = await fetch(new URL('/api/ingest/tenders/batch', portalUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ records: records.slice(i, i + 100) })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.ok !== true) {
      throw new Error('Preview ingestion failed (HTTP ' + response.status + '): ' + String(body.error || 'unknown error'));
    }
    added += Number(body.added) || 0;
    updated += Number(body.updated) || 0;
    received += Number(body.received) || 0;
  }
  console.log(JSON.stringify({
    target: 'preview',
    inputItems: items.length,
    validated: records.length,
    rejected: rejected.length,
    rejectedReasons: rejected.reduce((acc, item) => { acc[item.reason] = (acc[item.reason] || 0) + 1; return acc; }, {}),
    received, added, updated
  }, null, 2));
}
main().catch(error => { console.error('[apify-joneps-import] ' + error.message); process.exitCode = 1; });
