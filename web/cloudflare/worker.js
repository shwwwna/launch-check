// launch.bysnstudio.com on Cloudflare's free plan. The page's files are served straight from web/public. /api goes to one
// ScanDesk object, which runs scans one at a time.
import { DurableObject } from 'cloudflare:workers';
import { Desk } from './desk.js';
import { readPages } from './reader.js';
import { scan } from './scan.js';
import { visitorKey } from '../rules.js';

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

export class PageReader extends DurableObject {
  read(jobs) {
    return readPages(jobs);
  }
}

async function openBrowser(binding) {
  // Loaded only when a scan gets this far: it's large.
  const { launch } = await import('@cloudflare/playwright');
  try {
    return await launch(binding);
  } catch (e) {
    // The free plan opens one browser every 20 seconds. Once the day's time is used up, waiting doesn't help.
    if (!/429|rate limit/i.test(e.message) || /today/i.test(e.message)) throw e;
    await scheduler.wait(21_000);
    return launch(binding);
  }
}

export class ScanDesk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const allow = env.ALLOW ? env.ALLOW.split(',') : []; // local tests only: hosts to scan that aren't public
    const call = (lane, jobs) => env.READER.getByName(`reader-${lane}`).read(jobs);
    this.desk = new Desk({
      storage: ctx.storage,
      allow,
      scan: (job, onStep) => scan(job, { call, allow, onStep, openBrowser: () => openBrowser(env.BROWSER) }),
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
