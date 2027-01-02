'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');
const tls = require('node:tls');
const https = require('node:https');

const HOST = 'www.joneps.gov.jo';
const PATH = '/ep/invt/selectListTendInvitAL.do?searchTendStatusCd=Opened';
const PHASE_TIMEOUT_MS = 9000;

function elapsed(start) {
  return Date.now() - start;
}

function withTimeout(promiseFactory, ms = PHASE_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('PHASE_TIMEOUT')), ms);
    Promise.resolve().then(promiseFactory).then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); }
    );
  });
}

function safeError(error) {
  return String(error && (error.code || error.message) || 'UNKNOWN_ERROR').slice(0, 120);
}

async function checkDns() {
  const started = Date.now();
  try {
    const records = await withTimeout(() => dns.lookup(HOST, { all: true, verbatim: true }));
    return { ok: records.length > 0, durationMs: elapsed(started), recordCount: records.length, addressFamilies: [...new Set(records.map(r => r.family))] };
  } catch (error) {
    return { ok: false, durationMs: elapsed(started), error: safeError(error) };
  }
}

async function checkTcp(address) {
  const started = Date.now();
  return new Promise(resolve => {
    const socket = net.connect({ host: address.address, port: 443, family: address.family });
    let finished = false;
    const done = result => {
      if (finished) return;
      finished = true;
      socket.destroy();
      resolve({ durationMs: elapsed(started), ...result });
    };
    socket.setTimeout(PHASE_TIMEOUT_MS);
    socket.once('connect', () => done({ ok: true, remoteAddress: socket.remoteAddress, remotePort: socket.remotePort }));
    socket.once('timeout', () => done({ ok: false, error: 'TCP_TIMEOUT' }));
    socket.once('error', error => done({ ok: false, error: safeError(error) }));
  });
}

async function checkTls(address) {
  const started = Date.now();
  return new Promise(resolve => {
    const socket = tls.connect({
      host: address.address,
      port: 443,
      family: address.family,
      servername: HOST,
      rejectUnauthorized: true,
    });
    let finished = false;
    const done = result => {
      if (finished) return;
      finished = true;
      socket.destroy();
      resolve({ durationMs: elapsed(started), ...result });
    };
    socket.setTimeout(PHASE_TIMEOUT_MS);
    socket.once('secureConnect', () => done({
      ok: true,
      authorized: socket.authorized,
      protocol: socket.getProtocol(),
      cipher: socket.getCipher()?.name || null,
    }));
    socket.once('timeout', () => done({ ok: false, error: 'TLS_TIMEOUT' }));
    socket.once('error', error => done({ ok: false, error: safeError(error) }));
  });
}

async function checkHttp() {
  const started = Date.now();
  return new Promise(resolve => {
    const request = https.request({
      hostname: HOST,
      path: PATH,
      method: 'GET',
      headers: { 'User-Agent': 'MMC-JONEPS-Connectivity-Diagnostic/1.0', Accept: 'text/html,application/xhtml+xml' },
      timeout: 9000,
    }, response => {
      let bytes = 0;
      response.on('data', chunk => { bytes += chunk.length; });
      response.on('end', () => resolve({
        ok: response.statusCode >= 200 && response.statusCode < 400,
        durationMs: elapsed(started),
        statusCode: response.statusCode,
        contentType: response.headers['content-type'] || null,
        bytesReceived: bytes,
      }));
      response.on('error', error => resolve({ ok: false, durationMs: elapsed(started), error: safeError(error) }));
    });
    request.setTimeout(9000, () => request.destroy(new Error('HTTP_TIMEOUT')));
    request.once('error', error => resolve({ ok: false, durationMs: elapsed(started), error: safeError(error) }));
    request.end();
  });
}

async function runJonepsConnectivityDiagnostic() {
  const result = {
    target: 'https://' + HOST + PATH,
    startedAt: new Date().toISOString(),
    dns: null,
  };
  const dnsStarted = Date.now();
  let resolvedAddresses = [];
  try {
    resolvedAddresses = await withTimeout(() => dns.lookup(HOST, { all: true, verbatim: true }));
    result.dns = { ok: resolvedAddresses.length > 0, durationMs: elapsed(dnsStarted), recordCount: resolvedAddresses.length, addressFamilies: [...new Set(resolvedAddresses.map(r => r.family))] };
  } catch (error) {
    result.dns = { ok: false, durationMs: elapsed(dnsStarted), error: safeError(error) };
  }
  const address = resolvedAddresses[0];
  if (!result.dns.ok || !address) {
    result.tcp = { ok: false, skipped: true, reason: 'DNS_FAILED' };
    result.tls = { ok: false, skipped: true, reason: 'DNS_FAILED' };
    result.http = { ok: false, skipped: true, reason: 'DNS_FAILED' };
  } else {
    result.tcp = await checkTcp(address);
    result.tls = result.tcp.ok ? await checkTls(address) : { ok: false, skipped: true, reason: 'TCP_FAILED' };
    result.http = await checkHttp();
  }
  result.completedAt = new Date().toISOString();
  result.overall = result.http.ok ? 'http_reachable' : result.tls.ok ? 'tls_reachable_http_failed' : result.tcp.ok ? 'tcp_reachable_tls_failed' : result.dns.ok ? 'dns_only' : 'dns_failed';
  return result;
}

module.exports = { runJonepsConnectivityDiagnostic };
