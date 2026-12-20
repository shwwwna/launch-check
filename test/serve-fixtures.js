// Serves the practice sites on fixed ports so launch-check can be run against them by hand:
//   npm run fixtures
//   node bin/launch-check.js http://127.0.0.1:4102 --live http://127.0.0.1:4101 \
//     --domain www.example-studio.test --dns-from test/fixtures/dns.json
import { startFixtures } from './fixture-server.js';

const f = await startFixtures({ livePort: Number(process.env.LIVE_PORT || 4101), previewPort: Number(process.env.PREVIEW_PORT || 4102) });
console.log(`Live site (Webflow-like):  ${f.liveOrigin}`);
console.log(`Preview (Astro on Pages):  ${f.previewOrigin}`);
console.log('Ctrl+C to stop.');
