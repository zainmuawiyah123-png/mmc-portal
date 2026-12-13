'use strict';
/**
 * Minimal GET client for public tender pages. Unlike Node's global fetch,
 * https.request accepts family: 4 and uses IPv4 DNS lookup explicitly.
 */
const https = require('node:https');

function fetchHtmlIPv4(input, options = {}) {
  const headers = options.headers || {};
  const signal = options.signal;
  const timeoutMs = Number(options.timeoutMs) || 30000;
  const maxRedirects = 5;

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let req = null;

    const finishError = (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(error);
    };
    const onAbort = () => {
      if (req) req.destroy(Object.assign(new Error('Request aborted'), { name: 'AbortError' }));
      finishError(Object.assign(new Error('Request aborted'), { name: 'AbortError' }));
    };
    if (signal?.aborted) return onAbort();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    const requestUrl = (rawUrl, redirectsLeft) => {
      let url;
      try { url = new URL(rawUrl); } catch (e) { return finishError(e); }
      if (url.protocol !== 'https:') return finishError(new Error('Only HTTPS source URLs are allowed'));
      const request = https.request(url, {
        method: 'GET',
        family: 4,
        headers,
        servername: url.hostname,
        timeout: timeoutMs
      }, (response) => {
        const status = response.statusCode || 0;
        const location = response.headers.location;
        if ([301, 302, 303, 307, 308].includes(status) && location) {
          response.resume();
          if (redirectsLeft <= 0) return finishError(new Error('Too many redirects'));
          return requestUrl(new URL(location, url).toString(), redirectsLeft - 1);
        }
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('error', finishError);
        response.on('end', () => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          const body = Buffer.concat(chunks).toString('utf8');
          resolve({
            ok: status >= 200 && status < 300,
            status,
            headers: response.headers,
            text: async () => body
          });
        });
      });
      req = request;
      request.on('timeout', () => request.destroy(new Error('IPv4 HTTPS request timed out after ' + timeoutMs + 'ms')));
      request.on('error', finishError);
      request.end();
    };

    timer = setTimeout(() => {
      if (req) req.destroy(new Error('IPv4 HTTPS connection timed out after ' + timeoutMs + 'ms'));
      finishError(new Error('IPv4 HTTPS connection timed out after ' + timeoutMs + 'ms'));
    }, timeoutMs);
    requestUrl(input, maxRedirects);
  });
}

module.exports = { fetchHtmlIPv4 };
