// What a visitor may ask for. Shared by the scan server and the Cloudflare Worker in front of it, so no Node imports.
export const HOUR = 3_600_000;

// A typed address to a URL, or a sentence saying what's wrong with it.
export function readAddress(value, which, allow = []) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return { error: `Enter the ${which} site's address.` };
  const wrong = { error: `The ${which} site's address doesn't look right. It should look like www.example.com.` };
  if (text.length > 300 || /\s/.test(text)) return wrong;
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return wrong;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return wrong;
  url.hash = '';
  if (allow.includes(url.host)) return { url };
  // The URL parser has already turned every way of writing an IPv4 address into dotted numbers, and IPv6 into brackets.
  if (/^[\d.]+$|^\[/.test(url.hostname) || !/\.[a-z0-9-]{2,}\.?$/i.test(url.hostname)) return wrong;
  if (url.port) return { error: `The ${which} site's address has a port number (:${url.port}). Only normal web addresses can be scanned.` };
  return { url };
}

// One visitor: an IPv4 address, or an IPv6 /64, since one home connection holds that many addresses.
export function visitorKey(ip) {
  const address = String(ip || '').replace(/^::ffff:(?=\d+\.)/i, '');
  if (!address.includes(':')) return address;
  const [head, tail = ''] = address.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = address.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}

// Both addresses of a request: { old, new } as URLs, or { error, field } for the form.
export function checkRequest(body, allow = []) {
  const old = readAddress(body?.old, 'current', allow);
  if (old.error) return { error: old.error, field: 'old' };
  const fresh = readAddress(body?.new, 'new', allow);
  if (fresh.error) return { error: fresh.error, field: 'new' };
  if (old.url.host === fresh.url.host) return { error: 'Both addresses are the same site. Use the preview link your host gives you for the new one.', field: 'new' };
  return { old: old.url.href, new: fresh.url.href };
}

// times: when this visitor's scans in the last hour started. Returns what to tell them when they're at the limit.
export function overLimit(times, perHour, now) {
  if (!perHour || times.length < perHour) return null;
  const minutes = Math.ceil((HOUR - (now - times[0])) / 60_000);
  return `That's ${perHour} scans in an hour, which is the limit. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
}
