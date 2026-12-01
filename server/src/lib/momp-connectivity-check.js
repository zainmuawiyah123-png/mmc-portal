'use strict';

// Preview-only outbound reachability diagnostic for Egypt MOMP.
// It does not write to the tender database or download tender attachments.
async function runMompConnectivityCheck() {
  const targets = [
    'https://www.momp.gov.eg/Tenders/index',
    'https://mpcis.momp.gov.eg/Tenders/Index',
    'https://mpcis.momp.gov.eg/tenders/index',
    'https://htsdss.momp.gov.eg/Ar/Tenders.aspx',
    'https://fact200.momp.gov.eg/Ar/TendersFact.aspx'
  ];
  for (const target of targets) {
    const started = Date.now();
    try {
      const response = await fetch(target, {
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
          'User-Agent': 'Mozilla/5.0 (compatible; MMC-TenderWise/1.0)'
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000)
      });
      const reader = response.body && response.body.getReader ? response.body.getReader() : null;
      let body = '';
      if (reader) {
        while (body.length < 12000) {
          const part = await reader.read();
          if (part.done) break;
          body += Buffer.from(part.value).toString('utf8');
        }
        try { await reader.cancel(); } catch (_) {}
      } else {
        body = (await response.text()).slice(0, 12000);
      }
      const html = /<html|<!doctype/i.test(body);
      const tenderTerms = /tender|مناقصة|مناقصات|المناقصات/i.test(body);
      console.log('[MOMP-CONNECTIVITY] ' + JSON.stringify({
        requested: target,
        finalUrl: response.url,
        status: response.status,
        contentType: response.headers.get('content-type'),
        html,
        tenderTerms,
        bytesInspected: Buffer.byteLength(body),
        elapsedMs: Date.now() - started,
        preview: body.replace(/[\\r\\n\\t]+/g, ' ').slice(0, 180)
      }));
    } catch (error) {
      console.log('[MOMP-CONNECTIVITY] ' + JSON.stringify({
        requested: target,
        ok: false,
        error: String(error && error.cause && error.cause.code || error && error.name || 'FETCH_FAILED'),
        message: String(error && error.message || error).slice(0, 180),
        elapsedMs: Date.now() - started
      }));
    }
  }
}

module.exports = { runMompConnectivityCheck };
