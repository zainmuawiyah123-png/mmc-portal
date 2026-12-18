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
  const traceLabel = options.traceLabel || '';
  const trace = (message) => { if (traceLabel) console.log('[net-trace] ' + traceLabel + ' ' + message); };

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
      const reason = signal && signal.reason instanceof Error ? signal.reason : Object.assign(new Error('Request aborted'), { name: 'AbortError' });
      if (req) req.destroy(reason);
      finishError(reason);
    };
    if (signal?.aborted) return onAbort();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    const requestUrl = (rawUrl, redirectsLeft) => {
      let url;
      try { url = new URL(rawUrl); } catch (e) { return finishError(e); }
      if (url.protocol !== 'https:') return finishError(new Error('Only HTTPS source URLs are allowed'));
      let phase = 'dns';
      const request = https.request(url, {
        method: 'GET',
        // null leaves address-family selection to Node's resolver (IPv4/IPv6).
        family: options.family === null ? undefined : (options.family || 4),
        headers,
        servername: url.hostname,
        timeout: timeoutMs,
        insecureHTTPParser: options.insecureHTTPParser === true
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
      request.on('socket', socket => {
        trace('socket assigned host=' + url.hostname);
        // A pooled TLS socket can be reused by many requests. Do not attach
        // permanent diagnostic listeners on every request: that leaks listeners
        // and eventually raises MaxListenersExceededWarning during large syncs.
        if (!traceLabel) return;
        const onLookup=(error,address,family)=>{phase=error?'dns-error':'dns-resolved';trace('lookup phase='+phase+' address='+(address||'-')+' family='+(family||'-')+' code='+(error&&error.code||'-'));};
        const onConnect=()=>{phase='tcp-connected';trace('tcp connected host='+url.hostname);};
        const onSecureConnect=()=>{phase='tls-established';trace('TLS established host='+url.hostname);};
        socket.once('lookup',onLookup);
        socket.once('connect',onConnect);
        socket.once('secureConnect',onSecureConnect);
      });
      request.on('response', response => { phase = 'http-response'; trace('HTTP response status=' + response.statusCode + ' host=' + url.hostname); });
      request.on('timeout', () => { const error = Object.assign(new Error('HTTPS socket inactivity timeout after ' + timeoutMs + 'ms; phase=' + phase + '; remote=' + (request.socket && request.socket.remoteAddress || '-')), { code: 'ETIMEDOUT', phase }); trace('timeout phase=' + phase); request.destroy(error); finishError(error); });
      request.on('error', finishError);
      request.end();
    };

    timer = setTimeout(() => {
      const error = Object.assign(new Error('HTTPS total deadline exceeded after ' + timeoutMs + 'ms; phase=' + (req && req.socket && req.socket.encrypted ? 'tls-or-http' : 'connect-or-dns') + '; remote=' + (req && req.socket && req.socket.remoteAddress || '-')), { code: 'ETIMEDOUT' });
      trace('total deadline exceeded ' + error.message);
      if (req) req.destroy(error);
      finishError(error);
    }, timeoutMs);
    requestUrl(input, maxRedirects);
  });
}

module.exports = { fetchHtmlIPv4 };
