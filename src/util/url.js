// URL helpers shared by the crawler and the checks.

const ASSET_EXT = /\.(css|js|mjs|map|png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|woff2?|ttf|otf|eot|mp4|webm|mov|m4v|mp3|wav|ogg|pdf|zip|gz|json|xml|txt|csv|webmanifest)$/i;
const TRACKING_PARAMS = /^(utm_[a-z]+|fbclid|gclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi)$/i;

export function toUrl(value, base) {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

// Absolute http(s) URL without hash and without tracking parameters, or null.
export function normalize(value, base) {
  const u = toUrl(value, base);
  if (!u || !/^https?:$/.test(u.protocol)) return null;
  u.hash = '';
  for (const key of [...u.searchParams.keys()]) {
    if (TRACKING_PARAMS.test(key)) u.searchParams.delete(key);
  }
  return u.href;
}

export function pathOf(url) {
  const u = toUrl(url);
  return u ? u.pathname + u.search : url;
}

// 'root' for "/", 'slash' for "/work/", 'file' for "/work.html", 'noslash' for "/work".
export function slashStyle(pathname) {
  if (!pathname || pathname === '/') return 'root';
  if (pathname.endsWith('/')) return 'slash';
  const last = pathname.split('/').pop();
  if (/\.[a-z0-9]{2,5}$/i.test(last)) return 'file';
  return 'noslash';
}

export function stripSlash(pathname) {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
}

// True when two paths differ only by a trailing slash.
export function slashTwins(a, b) {
  return a !== b && stripSlash(a) === stripSlash(b);
}

export function isAssetPath(pathname) {
  return ASSET_EXT.test(pathname);
}

export function bareHost(host) {
  return String(host || '').replace(/^www\./i, '').toLowerCase();
}

// Swap the origin of `url` for `origin`, keeping path and query.
export function rebase(url, origin) {
  const u = toUrl(url);
  const o = toUrl(origin);
  if (!u || !o) return null;
  return o.origin + u.pathname + u.search;
}

export function majority(values) {
  const counts = new Map();
  for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1);
  let best = null;
  let bestCount = 0;
  for (const [v, c] of counts) {
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

export function countBy(values) {
  const out = {};
  for (const v of values) if (v) out[v] = (out[v] || 0) + 1;
  return out;
}

export function hostOf(url) {
  return toUrl(url)?.host || '';
}
