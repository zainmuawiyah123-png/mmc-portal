'use strict';

function decode(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&').replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"').replace(/&#x27;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}
function pageInfo(html) {
  const source = String(html || '');
  const m = source.match(/(?:Page\s*(\d+)\s*of\s*(\d+)|صفحة\s*(\d+)\s*من\s*(\d+))/i);
  if (m) return { current: Number(m[1] || m[3]), total: Number(m[2] || m[4]) };
  const current = source.match(/<span\b[^>]*class=["'][^"']*CurrentPageClass[^"']*["'][^>]*>\s*(\d+)\s*<\/span>/i);
  if (current) return { current: Number(current[1]), total: null };
  const sample = source.match(/.{0,100}(?:Page|page|pager|pagination|صفحة|CurrentPageClass).{0,180}/i);
  throw new Error('ASP.NET listing page number was not found; refusing a partial import. Pager context: ' +
    (sample ? sample[0].replace(/\s+/g, ' ') : source.slice(0, 350)));
}
function attrs(tag) {
  const out = {};
  for (const m of String(tag || '').matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}
function hiddenFields(html) {
  const fields = [];
  for (const m of String(html || '').matchAll(/<input\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if ((a.type || '').toLowerCase() === 'hidden' && a.name) fields.push([a.name, a.value || '']);
  }
  return fields;
}
function hasEnabledNext(html) {
  const source = String(html || '');
  for (const match of source.matchAll(/<input\b[^>]*>/gi)) {
    const a = attrs(match[0]);
    const disabled = /\bdisabled(?:\s|=|>)/i.test(match[0]) || /aspNetDisabled/i.test(a.class || '');
    // JPRC is RTL: the forward button has alt="Next" even though its image file is prev-page.png.
    // Do not mistake the disabled Previous button's next-page.png asset for a forward control.
    if ((a.type || '').toLowerCase() === 'image' && !disabled &&
        /^(next|التالي|الصفحة التالية)$/i.test((a.alt || a.title || '').trim())) return true;
  }
  const currentMatch = source.match(/<span\b[^>]*class=["'][^"']*CurrentPageClass[^"']*["'][^>]*>\s*(\d+)\s*<\/span>/i);
  const numberedInfo = currentMatch ? null : source.match(/(?:Page\s*(\d+)\s*of\s*\d+|صفحة\s*(\d+)\s*من\s*\d+)/i);
  const currentPage = currentMatch ? Number(currentMatch[1]) : numberedInfo ? Number(numberedInfo[1] || numberedInfo[2]) : null;
  for (const match of source.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)) {
    const tag = match[0], a = attrs((tag.match(/^<a\b([^>]*)>/i) || [,''])[1]);
    const visible = decode(tag.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (/^(next|next page|>|»|›|التالي|الصفحة التالية)$/i.test(visible) ||
        /next|التالي/i.test([a.title, a['aria-label'], a.rel].join(' '))) return true;
    if (currentPage !== null && /^\d+$/.test(visible) && Number(visible) > currentPage &&
        /__doPostBack/i.test(a.href || '')) return true;
  }
  return false;
}
function pagePostback(html, wantedPage) {
  const anchors = [...String(html || '').matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)];
  const parse = tag => {
    const a = attrs((tag.match(/^<a\b([^>]*)>/i) || [,''])[1]);
    const href = decode(a.href || '');
    const postback = href.match(/__doPostBack\s*\(\s*['"]([^'"]*)['"]\s*,\s*['"]([^'"]*)['"]\s*\)/i);
    return postback ? { target: postback[1], argument: postback[2] } : null;
  };
  for (const match of anchors) {
    const tag = match[0];
    const visible = decode(tag.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (visible === String(wantedPage)) {
      const result = parse(tag);
      if (result) return result;
    }
  }
  for (const match of anchors) {
    const tag = match[0];
    const a = attrs((tag.match(/^<a\b([^>]*)>/i) || [,''])[1]);
    const visible = decode(tag.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    const result = parse(tag);
    if (result && (/^(next|next page|>|»|›|التالي|الصفحة التالية)$/.test(visible.toLowerCase()) ||
      /next|التالي/i.test([a.title, a['aria-label'], a.rel].join(' ')))) return result;
  }
  for (const match of String(html || '').matchAll(/<input\b[^>]*>/gi)) {
    const a = attrs(match[0]);
    const disabled = /\bdisabled(?:\s|=|>)/i.test(match[0]) || /aspNetDisabled/i.test(a.class || '');
    if ((a.type || '').toLowerCase() === 'image' && !disabled &&
        /^(next|التالي|الصفحة التالية)$/i.test((a.alt || a.title || '').trim()) && a.name) {
      return { imageName: a.name };
    }
  }
  throw new Error('ASP.NET page ' + wantedPage + ' numeric or Next postback control was not found; refusing a partial import.');
}
function setCookies(previous, response) {
  const next = new Map((previous || '').split(/;\s*/).filter(Boolean).map(v => {
    const i = v.indexOf('='); return [v.slice(0, i), v.slice(i + 1)];
  }));
  let cookies = [];
  const responseHeaders = response && response.headers;
  if (responseHeaders && typeof responseHeaders.getSetCookie === 'function') cookies = responseHeaders.getSetCookie();
  else if (responseHeaders && typeof responseHeaders.get === 'function' && responseHeaders.get('set-cookie')) cookies = [responseHeaders.get('set-cookie')];
  for (const raw of cookies) {
    const pair = raw.split(';', 1)[0], i = pair.indexOf('=');
    if (i > 0) next.set(pair.slice(0, i), pair.slice(i + 1));
  }
  return [...next].map(([k, v]) => k + '=' + v).join('; ');
}
async function request(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try { return await fetch(url, { ...options, signal: controller.signal, redirect: 'follow' }); }
  finally { clearTimeout(timer); }
}
async function fetchAllAspNetPages({ url, headers = {}, maxPages = 50, sourceName = 'source' }) {
  const first = await request(url, { headers });
  if (!first.ok) throw new Error(sourceName + ' returned HTTP ' + first.status);
  let html = await first.text(), currentUrl = first.url || url, cookies = setCookies('', first);
  const info = pageInfo(html);
  if (info.current !== 1 || (info.total !== null && (info.total < 1 || info.total > maxPages))) {
    throw new Error(sourceName + ' returned unexpected pagination ' + info.current + '/' + info.total);
  }
  const pages = [{ html, page: 1 }];
  for (let nextPage = 2; nextPage <= (info.total || maxPages); nextPage++) {
    if (!hasEnabledNext(html)) {
      if (info.total !== null && nextPage <= info.total) {
        const current = String(html || '').match(/<span\b[^>]*class=["'][^"']*CurrentPageClass[^"']*["'][^>]*>[\s\S]{0,80}?<\/span>/i);
        const links = [...String(html || '').matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)].slice(-12).map(m => m[0].replace(/\s+/g, ' ').slice(0, 260));
        const inputs = [...String(html || '').matchAll(/<input\b[^>]*>/gi)].slice(-12).map(m => m[0].replace(/\s+/g, ' ').slice(0, 260));
        throw new Error(sourceName + ' pagination stopped early at page ' + (nextPage - 1) + ' of ' + info.total +
          '. Current control=' + (current ? current[0] : 'none') +
          '. Last links=' + JSON.stringify(links) + '. Last inputs=' + JSON.stringify(inputs));
      }
      break;
    }
    const postback = pagePostback(html, nextPage);
    const formTag = (html.match(/<form\b[^>]*>/i) || [])[0];
    if (!formTag) throw new Error(sourceName + ' page ' + (nextPage - 1) + ' has no ASP.NET form.');
    const formAttrs = attrs((formTag.match(/^<form\b([^>]*)>/i) || [,''])[1]);
    const action = new URL(formAttrs.action || currentUrl, currentUrl).toString();
    const body = new URLSearchParams();
    for (const [name, value] of hiddenFields(html)) body.append(name, value);
    if (postback.imageName) {
      body.set(postback.imageName + '.x', '1');
      body.set(postback.imageName + '.y', '1');
    } else {
      body.set('__EVENTTARGET', postback.target);
      body.set('__EVENTARGUMENT', postback.argument);
    }
    const response = await request(action, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Origin: new URL(currentUrl).origin,
        Referer: currentUrl,
        ...(cookies ? { Cookie: cookies } : {})
      },
      body: body.toString()
    });
    if (!response.ok) throw new Error(sourceName + ' page ' + nextPage + ' returned HTTP ' + response.status);
    const nextHtml = await response.text();
    const nextInfo = pageInfo(nextHtml);
    if (nextInfo.current !== nextPage || (info.total !== null && nextInfo.total !== info.total)) {
      throw new Error(sourceName + ' pagination mismatch: requested ' + nextPage + ', received ' + nextInfo.current + '/' + nextInfo.total);
    }
    html = nextHtml;
    currentUrl = response.url || action;
    cookies = setCookies(cookies, response);
    pages.push({ html, page: nextPage });
  }
  if (info.total === null && pages.length === maxPages && hasEnabledNext(html)) {
    throw new Error(sourceName + ' exceeded safety limit of ' + maxPages + ' pages; refusing a partial import.');
  }
  return { pages, pageCount: info.total || pages.length };
}
module.exports = { fetchAllAspNetPages, pageInfo, pagePostback, hasEnabledNext };
