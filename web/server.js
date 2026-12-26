// The free scan page: serves web/public, queues scans and runs each one in its own process.
//   npm run web            then open http://localhost:4200
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const HOUR = 3_600_000;

export const DEFAULTS = {
  maxPages: 150, // per site
  render: 3, // pages of the new site opened in Chromium
  maxBytes: 300_000_000, // per scan
  timeoutMs: 180_000,
  atOnce: 2,
  maxQueue: 10,
  perHour: 6, // scans per visitor
  keepMs: 24 * HOUR,
  sandbox: true,
  ipHeader: null, // e.g. cf-connecting-ip behind Cloudflare. Only set it when nothing can reach the server around the proxy.
  allow: [], // tests only: see gate.js
  engine: {}, // tests only: extra runCheck options
  log: (line) => console.log(line),
};

const HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

const FILES = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css', '/icon.svg': 'icon.svg' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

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
  if (net.isIP(url.hostname.replace(/^\[|\]$/g, '')) || !/\.[a-z0-9-]{2,}\.?$/i.test(url.hostname)) return wrong;
  if (url.port) return { error: `The ${which} site's address has a port number (:${url.port}). Only normal web addresses can be scanned.` };
  return { url };
}

// One visitor: an IPv4 address, or an IPv6 /64, since one home connection holds that many addresses.
export function visitorKey(ip) {
  const address = String(ip || '').replace(/^::ffff:(?=\d+\.)/i, '');
  if (net.isIP(address) !== 6) return address;
  const [head, tail = ''] = address.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = address.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}

async function readJson(req, max = 4000) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > max) return null;
  }
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

export async function createApp(options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const files = {};
  for (const [route, name] of Object.entries(FILES)) files[route] = { type: TYPES[path.extname(name)], body: await readFile(path.join(here, 'public', name)) };

  const scans = new Map(); // id -> { state, ... }, in memory only
  const queue = [];
  const recent = new Map(); // visitor -> times of their scans in the last hour
  const children = new Set();

  function finish(scan, answer) {
    if (scan.state === 'done' || scan.state === 'failed') return;
    const seconds = Math.round((Date.now() - scan.startedAt) / 1000);
    if (answer.result) {
      Object.assign(scan, { state: 'done', result: answer.result });
      // No addresses in the log: the page says they aren't kept.
      opts.log(`scan done in ${seconds}s: ${answer.result.blockers} blockers, ${answer.result.later} later`);
    } else {
      Object.assign(scan, { state: 'failed', error: answer.error || 'Something went wrong on our side. Try again in a few minutes.' });
      opts.log(`scan failed after ${seconds}s: ${answer.crash || 'could not scan'}`);
    }
  }

  function start(scan) {
    Object.assign(scan, { state: 'running', step: 'live', n: 0, startedAt: Date.now() });
    const child = fork(path.join(here, 'scan.js'), ['--child'], { execArgv: ['--max-old-space-size=768'], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    children.add(child);
    const { maxPages, render, maxBytes, sandbox, allow, engine } = opts;
    child.send({ old: scan.old, new: scan.new, maxPages, render, maxBytes, sandbox, allow, engine });
    let kill;
    const timer = setTimeout(() => {
      finish(scan, { error: 'The scan took too long, so it was stopped. A slow site can cause this. Try again later.' });
      child.kill('SIGTERM'); // lets Playwright close Chromium
      kill = setTimeout(() => child.kill('SIGKILL'), 5000);
    }, opts.timeoutMs);
    child.on('message', (m) => {
      if (m.step) {
        if (scan.state === 'running') Object.assign(scan, { step: m.step, n: m.n });
      } else finish(scan, m);
    });
    child.on('error', (e) => finish(scan, { crash: String(e) }));
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      clearTimeout(kill);
      children.delete(child);
      finish(scan, { crash: `the scan process stopped (${signal || code})` });
      next();
    });
  }

  function next() {
    while (queue.length && children.size < opts.atOnce) start(queue.shift());
  }

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [id, s] of scans) if (now - s.createdAt > opts.keepMs) scans.delete(id);
    for (const [who, times] of recent) if (now - times.at(-1) > HOUR) recent.delete(who);
  }, 60_000);
  sweep.unref();

  function add(body, who) {
    const old = readAddress(body?.old, 'current', opts.allow);
    if (old.error) return [400, { error: old.error, field: 'old' }];
    const fresh = readAddress(body?.new, 'new', opts.allow);
    if (fresh.error) return [400, { error: fresh.error, field: 'new' }];
    if (old.url.host === fresh.url.host) return [400, { error: 'Both addresses are the same site. Use the preview link your host gives you for the new one.', field: 'new' }];
    const now = Date.now();
    const times = (recent.get(who) || []).filter((t) => now - t < HOUR);
    if (times.length >= opts.perHour) return [429, { error: `That's ${opts.perHour} scans in an hour, which is the limit. Try again in ${Math.ceil((HOUR - (now - times[0])) / 60_000)} minutes.` }];
    if (queue.length >= opts.maxQueue) return [503, { error: 'Too many scans are waiting right now. Try again in a few minutes.' }];
    recent.set(who, [...times, now]);
    const scan = { id: randomBytes(12).toString('base64url'), old: old.url.href, new: fresh.url.href, state: 'queued', createdAt: now };
    scans.set(scan.id, scan);
    queue.push(scan);
    next();
    return [202, { id: scan.id }];
  }

  function view(scan) {
    const base = { state: scan.state, old: new URL(scan.old).host, new: new URL(scan.new).host };
    if (scan.state === 'queued') return { ...base, ahead: queue.indexOf(scan) + children.size };
    if (scan.state === 'running') return { ...base, step: scan.step, n: scan.n };
    if (scan.state === 'failed') return { ...base, error: scan.error };
    return { ...base, result: scan.result };
  }

  const server = http.createServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      const json = !Buffer.isBuffer(body);
      res.writeHead(status, { ...HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': json ? 'no-store' : 'no-cache', ...headers });
      res.end(req.method === 'HEAD' ? undefined : json ? JSON.stringify(body) : body);
    };
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (pathname === '/api/scans' && req.method === 'POST') {
        // Another site can't send this type without asking first, so it can't use its visitors to start scans.
        if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return send(415, { error: 'Send JSON.' });
        const body = await readJson(req);
        if (!body) return send(400, { error: 'Send the two addresses as JSON.' }, { connection: 'close' });
        const ip = (opts.ipHeader && req.headers[opts.ipHeader]) || req.socket.remoteAddress;
        return send(...add(body, visitorKey(ip)));
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { error: 'Not allowed.' }, { allow: 'GET, HEAD' });
      const api = /^\/api\/scans\/([\w-]{16})$/.exec(pathname);
      if (api) {
        const scan = scans.get(api[1]);
        return scan ? send(200, view(scan)) : send(404, { error: 'This result has expired. Results are kept for a day.' });
      }
      if (files[pathname]) return send(200, files[pathname].body, { 'content-type': files[pathname].type });
      // A result's own link. The page loads the result itself; search engines shouldn't list it.
      if (/^\/r\/[\w-]{16}$/.test(pathname)) return send(200, files['/'].body, { 'content-type': files['/'].type, 'x-robots-tag': 'noindex' });
      return send(404, { error: 'Not found.' });
    } catch (e) {
      opts.log(`request failed: ${e.stack || e}`);
      if (!res.headersSent) send(500, { error: 'Something went wrong on our side. Try again in a few minutes.' });
      else res.destroy();
    }
  });
  server.requestTimeout = 15_000;

  return {
    server,
    listen: (port, host) => new Promise((resolve, reject) => server.once('error', reject).listen(port, host, () => resolve(server.address().port))),
    async close() {
      clearInterval(sweep);
      queue.length = 0;
      await Promise.all([...children].map((c) => new Promise((r) => (c.once('exit', r), c.kill('SIGTERM'), setTimeout(() => c.kill('SIGKILL'), 5000).unref()))));
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const sandbox = process.env.CHROME_SANDBOX !== 'off';
  if (sandbox && process.getuid?.() === 0) {
    console.error("Chromium's sandbox doesn't work as root, and this page opens sites that strangers choose. Run it as a normal user, or set CHROME_SANDBOX=off to accept the risk.");
    process.exit(2);
  }
  const app = await createApp({ sandbox, ipHeader: process.env.IP_HEADER?.toLowerCase() || null });
  const port = await app.listen(Number(process.env.PORT || 4200), process.env.HOST || '127.0.0.1');
  console.log(`Free scan page: http://localhost:${port}`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close().then(() => process.exit(0)));
}
