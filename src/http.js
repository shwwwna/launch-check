// HTTP client that records every redirect hop, caches per run and limits concurrency.
import { fetch as proxiedFetch, ProxyAgent } from 'undici';
import { createLimiter } from './util/limit.js';

export const USER_AGENT = 'Mozilla/5.0 (compatible; launch-check/0.1)';
const REDIRECT = new Set([301, 302, 303, 307, 308]);
const TEXTUAL = /html|xml|text|json|javascript|css/i;

function errorCode(e) {
  return e?.cause?.code || (e?.name === 'TimeoutError' ? 'timeout' : null) || e?.code || e?.message || String(e);
}

async function readCapped(res, max) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let size = 0;
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    out += decoder.decode(value, { stream: true });
    if (size > max) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return out + decoder.decode();
}

// proxy: an http:// proxy URL that every request must go through. Without it, requests go out directly.
export function createFetcher({ concurrency = 6, timeout = 20000, userAgent = USER_AGENT, maxBody = 5_000_000, proxy = null } = {}) {
  const limit = createLimiter(concurrency);
  // Tunnel plain http too, so a refusal by the proxy is a network error and never looks like the site's own answer.
  const dispatcher = proxy ? new ProxyAgent({ uri: proxy, proxyTunnel: true }) : null;
  const send = dispatcher ? (url, init) => proxiedFetch(url, { ...init, dispatcher }) : fetch;
  const cache = new Map();
  let requests = 0;

  async function once(url, method) {
    requests++;
    return send(url, {
      method,
      redirect: 'manual',
      headers: {
        'user-agent': userAgent,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(timeout),
    });
  }

  async function follow(url, method, wantBody, maxHops) {
    const chain = [];
    const seen = new Set();
    let current = url;
    for (let hop = 0; hop <= maxHops; hop++) {
      let res;
      try {
        res = await once(current, method);
      } catch (first) {
        if (errorCode(first) === 'timeout') return { url, chain, finalUrl: current, status: 0, error: 'timeout', headers: {} };
        try {
          res = await once(current, method);
        } catch (e) {
          return { url, chain, finalUrl: current, status: 0, error: errorCode(e), headers: {} };
        }
      }
      const headers = {};
      for (const [k, v] of res.headers) headers[k.toLowerCase()] = v;
      const location = res.headers.get('location');
      if (REDIRECT.has(res.status) && location) {
        const next = new URL(location, current).href;
        chain.push({ url: current, status: res.status, location: next });
        await res.body?.cancel().catch(() => {});
        if (seen.has(next) || next === current) {
          return { url, chain, finalUrl: next, status: res.status, error: 'redirect loop', headers };
        }
        // Caller asked us to stop here (probe) or the chain is too long: return the redirect itself.
        if (chain.length > maxHops) {
          return { url, chain, finalUrl: next, status: res.status, headers, error: maxHops > 0 ? 'too many redirects' : null };
        }
        seen.add(current);
        current = next;
        continue;
      }
      const contentType = headers['content-type'] || '';
      let body = null;
      if (wantBody && method !== 'HEAD' && (TEXTUAL.test(contentType) || !contentType)) {
        try {
          body = await readCapped(res, maxBody);
        } catch (e) {
          return { url, chain, finalUrl: current, status: res.status, error: errorCode(e), headers, contentType };
        }
      } else {
        await res.body?.cancel().catch(() => {});
      }
      return { url, chain, finalUrl: current, status: res.status, headers, contentType, body };
    }
    return { url, chain, finalUrl: current, status: 0, error: 'too many redirects', headers: {} };
  }

  function request(url, { method = 'GET', body = true, maxHops = 10 } = {}) {
    const key = `${method} ${body ? 'b' : '-'} ${maxHops} ${url}`;
    if (!cache.has(key)) cache.set(key, limit(() => follow(url, method, body, maxHops)));
    return cache.get(key);
  }

  return {
    get: (url, opts) => request(url, opts),
    // Status and headers only. Falls back to GET for servers that refuse HEAD.
    async head(url) {
      const r = await request(url, { method: 'HEAD', body: false });
      if ([400, 403, 405, 501].includes(r.status) || r.status === 0) {
        const g = await request(url, { method: 'GET', body: false });
        if (g.status) return g;
      }
      return r;
    },
    // One hop only: what does this exact URL answer?
    probe: (url, method = 'GET') => request(url, { method, body: false, maxHops: 0 }),
    get requests() {
      return requests;
    },
  };
}
