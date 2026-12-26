// The free scan page: serves web/public, queues scans and runs each one in its own process.
//   npm run web            then open http://localhost:4200
import http from 'node:http';
import path from 'node:path';
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { HOUR, checkRequest, overLimit, visitorKey } from './rules.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULTS = {
  maxPages: 150, // per site
  render: 3, // pages of the new site opened in Chromium
  maxBytes: 300_000_000, // per scan
  timeoutMs: 180_000,
  atOnce: 2,
  maxQueue: 10,
  perHour: 6, // scans per visitor; 0 for no limit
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
      opts.log(`scan done in ${seconds}s: ${answer.result.blockers} blockers, ${answer.result.later} later${answer.warn ? `. Incomplete: ${answer.warn}` : ''}`);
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
    const asked = checkRequest(body, opts.allow);
    if (asked.error) return [400, asked];
    const now = Date.now();
    const times = (recent.get(who) || []).filter((t) => now - t < HOUR);
    const over = overLimit(times, opts.perHour, now);
    if (over) return [429, { error: over }];
    if (queue.length >= opts.maxQueue) return [503, { error: 'Too many scans are waiting right now. Try again in a few minutes.' }];
    recent.set(who, [...times, now]);
    const scan = { id: randomBytes(12).toString('base64url'), old: asked.old, new: asked.new, state: 'queued', createdAt: now };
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
  const perHour = /^\d+$/.test(process.env.SCANS_PER_HOUR || '') ? Number(process.env.SCANS_PER_HOUR) : DEFAULTS.perHour;
  const app = await createApp({ sandbox, perHour, ipHeader: process.env.IP_HEADER?.toLowerCase() || null });
  const port = await app.listen(Number(process.env.PORT || 4200), process.env.HOST || '127.0.0.1');
  console.log(`Free scan page: http://localhost:${port}`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close().then(() => process.exit(0)));
}
