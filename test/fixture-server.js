// Serves the practice sites from memory. Each site behaves like its host:
// the live site strips trailing slashes (like Webflow), the preview adds them with a 308 and
// applies _redirects first (like Cloudflare Pages), and unknown paths get the site's 404 page.
import http from 'node:http';
import { liveSite, previewSite } from './fixtures/sites.js';

const TYPES = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
};

const hasExt = (p) => /\.[a-z0-9]{2,5}$/i.test(p.split('/').pop());

function createSiteServer(site, vars) {
  const fill = (body) => (typeof body === 'string' ? body.replace(/%%(\w+)%%/g, (m, k) => vars[k] ?? m) : body);
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture');
    const p = decodeURIComponent(url.pathname);
    const send = (status, file, extra = {}) => {
      const body = file ? Buffer.from(fill(file.body)) : Buffer.alloc(0);
      res.writeHead(status, { 'content-type': file ? TYPES[file.type] : 'text/plain', 'content-length': body.length, ...site.headers, ...(file?.headers || {}), ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const redirect = (status, location) => {
      res.writeHead(status, { location: fill(location), 'content-length': 0, ...site.headers });
      res.end();
    };
    for (const [from, to, status] of site.redirects) {
      if (p === from || p === `${from}/`) return redirect(status, to);
    }
    if (site.slash === 'add' && !p.endsWith('/') && !hasExt(p) && site.files[`${p}/`]) return redirect(308, `${p}/${url.search}`);
    if (site.slash === 'strip' && p.length > 1 && p.endsWith('/') && site.files[p.slice(0, -1)]) return redirect(301, `${p.slice(0, -1)}${url.search}`);
    const file = site.files[p];
    if (file) return send(200, file);
    return send(404, site.notFound);
  });
}

const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
  });

export async function startFixtures({ livePort = 0, previewPort = 0 } = {}) {
  const vars = {};
  const live = createSiteServer(liveSite, vars);
  const preview = createSiteServer(previewSite, vars);
  const lp = await listen(live, livePort);
  const pp = await listen(preview, previewPort);
  vars.LIVE_ORIGIN = `http://127.0.0.1:${lp}`;
  vars.PREVIEW_ORIGIN = `http://127.0.0.1:${pp}`;
  return {
    liveOrigin: vars.LIVE_ORIGIN,
    previewOrigin: vars.PREVIEW_ORIGIN,
    close: () => Promise.all([live, preview].map((s) => new Promise((r) => s.close(r)))),
  };
}
