// DNS records for the production domain: system resolver, then DNS over HTTPS, or a JSON file.
const METHOD = { A: 'resolve4', AAAA: 'resolve6', CNAME: 'resolveCname', MX: 'resolveMx', TXT: 'resolveTxt', NS: 'resolveNs', CAA: 'resolveCaa' };
const DOH_TYPE = { A: 1, NS: 2, CNAME: 5, MX: 15, TXT: 16, AAAA: 28, CAA: 257 };
const EMPTY = new Set(['ENODATA', 'ENOTFOUND', 'NOTFOUND', 'ENOENT']);

export function dnsNames(domain) {
  const apex = String(domain).toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  return { apex, www: `www.${apex}`, dmarc: `_dmarc.${apex}`, dkimGoogle: `google._domainkey.${apex}`, dkimMs: `selector1._domainkey.${apex}` };
}

const queries = (n) => [
  ['apex', 'A', n.apex],
  ['apex', 'AAAA', n.apex],
  ['apex', 'NS', n.apex],
  ['apex', 'MX', n.apex],
  ['apex', 'TXT', n.apex],
  ['apex', 'CAA', n.apex],
  ['www', 'CNAME', n.www],
  ['www', 'A', n.www],
  ['dmarc', 'TXT', n.dmarc],
  ['dkimGoogle', 'TXT', n.dkimGoogle],
  ['dkimMs', 'CNAME', n.dkimMs],
];

const blank = () => ({ apex: {}, www: {}, dmarc: {}, dkimGoogle: {}, dkimMs: {} });
const lower = (v) => String(v).toLowerCase().replace(/\.$/, '');

function fromSystem(type, value) {
  if (type === 'TXT') return value.map((parts) => parts.join(''));
  if (type === 'MX') return value.map((m) => ({ priority: m.priority, exchange: lower(m.exchange) })).sort((a, b) => a.priority - b.priority);
  if (type === 'CAA') return value.map((c) => Object.entries(c).filter(([k]) => k !== 'critical').map(([k, v]) => `${c.critical || 0} ${k} "${v}"`)[0]);
  return value.map(lower);
}

function fromDoh(type, data) {
  if (type === 'TXT') return data.replace(/^"|"$/g, '').replace(/"\s*"/g, '');
  if (type === 'MX') {
    const [priority, exchange] = data.split(/\s+/);
    return { priority: Number(priority), exchange: lower(exchange) };
  }
  return type === 'CAA' ? data : lower(data);
}

async function viaSystem(names) {
  const { Resolver } = await import('node:dns/promises');
  const r = new Resolver({ timeout: 4000, tries: 2 });
  await r.resolve4('one.one.one.one'); // throws when this machine can't resolve public names
  const records = blank();
  await Promise.all(
    queries(names).map(async ([slot, type, name]) => {
      try {
        records[slot][type] = fromSystem(type, await r[METHOD[type]](name));
      } catch (e) {
        records[slot][type] = EMPTY.has(e.code) ? [] : null;
      }
    }),
  );
  return records;
}

// One DNS-over-HTTPS lookup: the values, [] when there are none, or null when the lookup failed.
export async function ask(name, type) {
  const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`DoH ${res.status}`);
  const j = await res.json();
  if (j.Status === 3) return [];
  if (j.Status !== 0) return null;
  return (j.Answer || []).filter((a) => a.type === DOH_TYPE[type]).map((a) => fromDoh(type, a.data));
}

async function viaDoh(names) {
  await ask('one.one.one.one', 'A');
  const records = blank();
  await Promise.all(
    queries(names).map(async ([slot, type, name]) => {
      records[slot][type] = await ask(name, type).catch(() => null);
    }),
  );
  return records;
}

// Records file: the same shape as `records` ({ apex: { A: [...] }, www: { CNAME: [...] }, ... }).
function fill(data) {
  const records = blank();
  for (const [slot, type] of queries(dnsNames('x.y'))) {
    const v = data?.[slot]?.[type];
    records[slot][type] = Array.isArray(v) ? v : [];
  }
  return records;
}

// system: false goes straight to DNS over HTTPS.
export async function collectDns(domain, { fromFile, system = true } = {}) {
  const names = dnsNames(domain);
  if (fromFile) {
    const { readFile } = await import('node:fs/promises');
    const data = JSON.parse(await readFile(fromFile, 'utf8'));
    return { ok: true, source: 'records file', names, records: fill(data) };
  }
  if (system) {
    try {
      return { ok: true, source: 'system DNS', names, records: await viaSystem(names) };
    } catch {
      // fall through
    }
  }
  try {
    return { ok: true, source: 'DNS over HTTPS (dns.google)', names, records: await viaDoh(names) };
  } catch {
    return { ok: false, names, error: 'DNS lookups failed from this machine (no resolver or DNS-over-HTTPS access)' };
  }
}
