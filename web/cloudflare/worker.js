// launch.bysnstudio.com on Cloudflare. The page's files are served straight from web/public, so opening the page
// costs nothing. /api goes to one Durable Object, which wakes the scanner container only when there's a scan to run.
import { DurableObject } from 'cloudflare:workers';
import { Desk } from './desk.js';
import { visitorKey } from '../rules.js';

const PORT = 8080;
const IDLE_MS = 3 * 60_000; // how long the scanner stays awake after the last scan
const SIZE = { vcpu: 1, memoryMib: 4096, diskMb: 6000 };

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

export class ScanDesk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const { container } = ctx;
    if (container.running) ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(IDLE_MS));

    const ask = async (path, init) => {
      const res = await container.getTcpPort(PORT).fetch(`http://scanner${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
      return { status: res.status, body: await res.json() };
    };
    this.desk = new Desk({
      storage: ctx.storage,
      scanner: {
        running: () => container.running,
        async ready() {
          if (!container.running) {
            container.start({ image: container.images.scanner, instance: SIZE, enableInternet: true, env: { CHROME_SANDBOX: env.CHROME_SANDBOX || 'on' } });
            // Without this, a failed start is an unhandled error. The loop below reports it.
            container.monitor().catch((e) => console.log(`scanner stopped: ${e.message || e}`));
          }
          await container.setInactivityTimeout(IDLE_MS);
          let last;
          for (const end = Date.now() + 60_000; Date.now() < end; ) {
            try {
              const res = await container.getTcpPort(PORT).fetch('http://scanner/icon.svg', { signal: AbortSignal.timeout(2000) });
              await res.body?.cancel();
              if (res.ok) return;
              last = new Error(`it answered ${res.status}`);
            } catch (e) {
              last = e;
            }
            if (!container.running) break;
            await scheduler.wait(300);
          }
          throw last;
        },
        post: (body) => ask('/api/scans', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        get: (id) => ask(`/api/scans/${id}`),
      },
    });
  }

  add(body, visitor) {
    return this.desk.add(body, visitor);
  }
  view(id) {
    return this.desk.view(id);
  }
  alarm() {
    return this.desk.tick();
  }
}

async function readJson(request, max = 4000) {
  if (Number(request.headers.get('content-length') || 0) > max) return null;
  const text = await request.text();
  try {
    return text.length > max ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const desk = () => env.DESK.getByName('main');
    try {
      if (pathname === '/api/scans' && request.method === 'POST') {
        // Another site can't send this type without asking first, so it can't use its visitors to start scans.
        if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) return json(415, { error: 'Send JSON.' });
        const body = await readJson(request);
        if (!body) return json(400, { error: 'Send the two addresses as JSON.' });
        return json(...(await desk().add(body, visitorKey(request.headers.get('cf-connecting-ip')))));
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'Not allowed.' }, { allow: 'GET, HEAD' });
      const scan = /^\/api\/scans\/([\w-]{16})$/.exec(pathname);
      if (scan) return json(...(await desk().view(scan[1])));
      if (/^\/r\/[\w-]{16}$/.test(pathname)) {
        // A result's own link. The page loads the result itself; search engines shouldn't list it.
        const page = await env.ASSETS.fetch(new URL('/', request.url));
        const res = new Response(page.body, page);
        res.headers.set('x-robots-tag', 'noindex');
        return res;
      }
      return json(404, { error: 'Not found.' });
    } catch (e) {
      console.error(e.stack || e);
      return json(500, { error: 'Something went wrong on our side. Try again in a few minutes.' });
    }
  },
};
