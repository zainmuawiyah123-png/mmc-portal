'use strict';
const { fetchAllAspNetPages } = require('../server/src/lib/aspnet-pager');
const { parseJPRCRows } = require('../server/src/lib/jprc-sync');
const { parseApcRows } = require('../server/src/lib/apc-sync');

const sources = [
  {
    name: 'JPRC',
    url: 'https://www.jopetrol.jo/AR/Modules/Tenders',
    maxPages: 30,
    parse: parseJPRCRows
  },
  {
    name: 'APC',
    url: 'https://arabpotash.com/EN/Modules/Tenders',
    maxPages: 50,
    parse: parseApcRows
  }
];
const headers = {
  Accept: 'text/html,application/xhtml+xml',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36'
};

(async () => {
  let failed = false;
  for (const source of sources) {
    try {
      const result = await fetchAllAspNetPages({
        url: source.url,
        headers,
        maxPages: source.maxPages,
        sourceName: source.name
      });
      const seen = new Set();
      const duplicates = [];
      const perPage = result.pages.map(page => {
        const rows = source.parse(page.html);
        const ids = rows.map(row => String(row.id));
        for (const id of ids) {
          if (seen.has(id)) duplicates.push(id);
          seen.add(id);
        }
        return { page: page.page, parsedRows: rows.length, ids };
      });
      console.log(source.name + '_PAGINATION_RESULT ' + JSON.stringify({
        pageCount: result.pageCount,
        pagesFetched: result.pages.length,
        perPage,
        uniqueIds: seen.size,
        duplicateIds: [...new Set(duplicates)],
        deduplicatedBySync: true
      }));
      if (!result.pages.length || (source.name === 'APC' && result.pages.length !== 50) ||
          (source.name === 'JPRC' && result.pages.length !== 9)) failed = true;
    } catch (error) {
      failed = true;
      console.error(source.name + '_PAGINATION_ERROR ' + String(error && error.stack || error));
    }
  }
  if (failed) process.exitCode = 1;
})();
