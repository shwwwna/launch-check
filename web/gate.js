// The only way out for a free scan. A visitor picks the addresses, so every connection, from the crawler and from
// Chromium, goes through this local proxy. It looks the host up, refuses anything that isn't a public address, and
// connects to the exact address it checked, so a second DNS answer can't swap in a private one.
import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns/promises';

const refused = new net.BlockList();
for (const range of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24',
  '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
]) {
  const [address, bits] = range.split('/');
  refused.addSubnet(address, Number(bits), 'ipv4');
}
// IPv6: only global unicast is allowed, minus documentation ranges and tunnels that can carry a private IPv4 address.
const global6 = new net.BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) refused.addSubnet(address, bits, 'ipv6');

export function isPublicAddress(ip) {
  const family = net.isIP(ip);
  if (family === 4) return !refused.check(ip, 'ipv4');
  if (family === 6) return global6.check(ip, 'ipv6') && !refused.check(ip, 'ipv6');
  return false;
}

export class Refused extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// allow: "host:port" entries let through unchecked. Only the tests use it, for the practice sites on 127.0.0.1.
export async function resolvePublic(host, port, { allow = [], lookup = dns.lookup } = {}) {
  const name = host.replace(/^\[|\]$/g, '');
  if (allow.includes(`${name}:${port}`)) return [name];
  if (port !== 80 && port !== 443) throw new Refused('PORT', `port ${port} isn't allowed`);
  let addresses;
  if (net.isIP(name)) addresses = [name];
  else {
    try {
      addresses = (await lookup(name, { all: true, order: 'ipv4first' })).map((a) => a.address);
    } catch {
      throw new Refused('NOT_FOUND', `${name} has no address`);
    }
  }
  if (!addresses.length) throw new Refused('NOT_FOUND', `${name} has no address`);
  if (!addresses.every(isPublicAddress)) throw new Refused('PRIVATE', `${name} isn't a public address`);
  return addresses;
}

function connectFirst(addresses, port, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const attempt = (i) => {
      const socket = net.connect({ host: addresses[i], port });
      const fail = (e) => {
        socket.destroy();
        if (i + 1 < addresses.length && i < 3) attempt(i + 1);
        else reject(e);
      };
      const timer = setTimeout(() => fail(new Error('timeout')), timeout);
      socket.once('error', fail);
      socket.once('close', () => clearTimeout(timer));
      socket.once('connect', () => {
        clearTimeout(timer);
        socket.off('error', fail);
        resolve(socket);
      });
    };
    attempt(0);
  });
}

// maxBytes: what one scan may download. Past it the gate closes and every request fails.
export async function openGate({ allow = [], lookup, maxBytes = 300_000_000 } = {}) {
  const sockets = new Set();
  const state = { bytes: 0, full: false };
  const track = (socket) => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
    return socket;
  };
  const count = (chunk) => {
    state.bytes += chunk.length;
    if (state.bytes > maxBytes && !state.full) {
      state.full = true;
      for (const s of sockets) s.destroy();
    }
  };
  const dial = async (host, port) => {
    if (state.full) throw new Refused('FULL', 'download limit reached');
    return track(await connectFirst(await resolvePublic(host, port, { allow, lookup }), port));
  };

  // Plain http from Chromium. A refusal closes the connection: an error page here would look like the site's answer.
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url);
      if (url.protocol !== 'http:') throw new Refused('SCHEME', 'http only');
      const socket = await dial(url.hostname, Number(url.port || 80));
      const headers = { ...req.headers, host: url.host, connection: 'close' };
      delete headers['proxy-connection'];
      delete headers['proxy-authorization'];
      const out = http.request({ createConnection: () => socket, method: req.method, path: url.pathname + url.search, headers }, (r) => {
        r.on('data', count);
        res.writeHead(r.statusCode, r.statusMessage, r.rawHeaders);
        r.pipe(res);
      });
      out.on('error', () => res.destroy());
      res.on('close', () => out.destroy());
      req.pipe(out);
    } catch {
      res.destroy();
    }
  });

  server.on('connect', async (req, client, head) => {
    track(client);
    try {
      const target = new URL(`http://${req.url}`);
      const upstream = await dial(target.hostname, Number(target.port || 80));
      if (client.destroyed) return upstream.destroy();
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.on('data', count);
      client.pipe(upstream).pipe(client);
      client.once('close', () => upstream.destroy());
      upstream.once('close', () => client.destroy());
    } catch {
      client.end('HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n');
    }
  });
  server.on('connection', track);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    close() {
      for (const s of sockets) s.destroy();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
