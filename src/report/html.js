// The report as a designed page. One HTML file; homepage screenshots sit beside it in screenshots/.
// Same content and order as report.md: summary, P0, P1, P2, then the reference sections.
import { summarize, isSpeed, speedTargets } from './summary.js';
import { p2Prompt, p2Intro, whereOf, howChecked, dnsSourceText } from './markdown.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const anchor = (ref) => ref.toLowerCase().replace('.', '-');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const CSS = `
:root{color-scheme:light dark;--bg:light-dark(#fff,#120d0b);--ink:light-dark(#111,#f3eee8);--muted:light-dark(#5d5853,#b4aba3);--rule:light-dark(#e5e1dc,#34271f);--code:light-dark(#f7f4f1,#1c1411);--red:#ff4a1c;--on-red:#140b07}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16.5px/1.55 "Instrument Sans",system-ui,-apple-system,"Segoe UI",sans-serif;overflow-x:clip}
h1,h2,.n,.fig b,.count{font-family:"Sofia Sans Condensed","Arial Narrow",system-ui,sans-serif;font-weight:800;line-height:1.05}
h1{font-size:clamp(32px,5vw,52px);margin:0 0 20px;overflow-wrap:break-word}
h2{font-size:clamp(28px,3.4vw,40px);margin:0}
h3{font-size:19px;line-height:1.3;margin:0}
p{margin:0 0 12px}
a{color:inherit;text-decoration-thickness:1px;text-underline-offset:3px}
a:focus-visible,button:focus-visible,summary:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
.wrap{max-width:1240px;margin:0 auto;padding:0 max(16px,3vw)}
pre,.scroll{overflow-x:auto}code{overflow-wrap:anywhere}html{scroll-padding-top:72px}

.hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);min-height:min(86vh,680px);border-bottom:1px solid var(--rule)}
.hero-text{padding:44px 40px 56px max(16px,calc((100vw - 1240px) / 2 + 3vw));align-self:start}
.meta{color:var(--muted);font-size:15px;margin-bottom:28px}
.lede{font-size:clamp(18px,1.8vw,21px);line-height:1.45;max-width:34em}
.mass{display:flex;align-items:flex-end;min-height:360px}
.bar{flex:1;height:var(--h);display:flex;flex-direction:column;gap:6px;padding:18px 18px 20px;background:var(--red);color:var(--on-red);text-decoration:none}
.bar+.bar{box-shadow:inset 1px 0 0 rgba(0,0,0,.28)}
.bar.zero{background:transparent;color:var(--ink);box-shadow:inset 0 0 0 2px var(--red)}
.n{font-size:clamp(56px,8vw,120px);line-height:.9}
.t{font-size:15px;line-height:1.3}.t b{display:block;font-size:17px}

.figs{border-bottom:1px solid var(--rule)}
.figs .row{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.fig{padding:22px 20px 22px 0;border-right:1px solid var(--rule);margin-right:20px}
.fig:last-child{border-right:0}
.fig b{display:block;font-size:clamp(36px,4vw,52px)}.fig b.hot{color:var(--red)}
.fig span{display:block;font-size:15px}.fig small{display:block;color:var(--muted);font-size:14px}
.figs p{color:var(--muted);font-size:14px;padding:0 0 18px;margin:0}

nav.links{border-bottom:1px solid var(--rule);background:var(--bg)}
nav.links .wrap{display:flex;gap:4px 22px;white-space:nowrap}
nav.links a{flex:none;display:inline-flex;align-items:center;min-height:48px;text-decoration:none;font-weight:600;font-size:15px}
nav.links a:hover{text-decoration:underline}
@media(min-width:900px){nav.links{position:sticky;top:0;z-index:5}}

section.block{padding:56px 0 40px;border-bottom:1px solid var(--rule)}
.head{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 24px;align-items:end;margin-bottom:12px}
.count{font-size:clamp(56px,7vw,96px);line-height:.85;color:var(--red)}
.intro{max-width:46em;color:var(--muted);margin:10px 0 18px}
.warn{border:2px solid var(--red);padding:12px 16px;margin:24px 0 0}

.finding{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:10px 48px;padding:28px 0;border-top:1px solid var(--rule)}
.finding .body{max-width:74ch}
.ref{display:inline-block;font-size:14px;font-weight:600;padding:1px 7px;border-radius:3px;margin-bottom:8px;border:1.5px solid var(--red)}
.ref.P0{background:var(--red);color:var(--on-red)}
.ref.P2{border-color:var(--rule)}
.note{color:var(--muted)}
@media(max-width:820px){.finding{grid-template-columns:minmax(0,1fr)}}

.code{margin:16px 0 8px;border:1px solid var(--rule);border-radius:6px;background:var(--code)}
.code-bar{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:0 0 0 14px;border-bottom:1px solid var(--rule);font-size:14px;color:var(--muted)}
.code button{font:600 15px/1 "Instrument Sans",system-ui,sans-serif;min-height:44px;padding:0 16px;border:0;border-left:1px solid var(--rule);background:transparent;color:var(--ink);cursor:pointer;border-radius:0 6px 0 0}
.code button:hover{background:var(--red);color:var(--on-red)}
pre{margin:0;padding:14px;font:13.5px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:460px;overflow:auto}

details{margin-top:10px}
summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:600;font-size:15px}
table{width:100%;border-collapse:collapse;font-size:15px}
th,td{text-align:left;vertical-align:top;padding:10px 14px 10px 0;border-bottom:1px solid var(--rule)}
th{font-weight:600;color:var(--muted)}
td a{font-weight:600}

.steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px 40px;margin-top:20px}
.steps h3{padding-bottom:10px;border-bottom:3px solid var(--red);margin-bottom:12px}
.steps ol,ul.plain{margin:0;padding-left:1.3em}.steps li,ul.plain li{margin-bottom:10px}
@media(max-width:820px){.steps{grid-template-columns:minmax(0,1fr)}}

.shots{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,1fr);gap:24px;margin-top:20px;align-items:start}
figure{margin:0}figure img{display:block;width:100%;height:auto;max-height:620px;object-fit:cover;object-position:top;border:1px solid var(--rule)}
figcaption{font-size:14px;color:var(--muted);margin-top:8px}
@media(max-width:700px){.shots{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.shots figure:nth-child(odd){grid-column:1/-1}}

footer{padding:32px 0 48px;color:var(--muted);font-size:15px}

@media(max-width:760px){
  .hero{grid-template-columns:minmax(0,1fr);min-height:0}
  .hero-text{padding:28px 16px 28px}
  .mass{min-height:0;height:300px}
  .bar{padding:12px 12px 14px}.n{font-size:56px}.t span{display:none}
}
@media(max-width:600px){table{font-size:14px}.stack thead{display:none}.stack tr{display:grid;padding-block:10px;border-bottom:1px solid var(--rule)}.stack td{display:flow-root;border:0;padding:3px 0;padding-inline-start:7em;text-align:start}.stack td::before{content:attr(data-l);float:inline-start;width:6.5em;margin-inline-start:-7em;white-space:normal;color:var(--muted);font-size:13px}.stack td:empty{display:none}}
@media print{nav.links,.code button{display:none}.hero{min-height:0}pre{max-height:none}}
`;

const SCRIPT = `{
  for (const b of document.querySelectorAll('[data-copy]')) {
    b.addEventListener('click', async () => {
      const pre = document.getElementById(b.dataset.copy);
      try {
        await navigator.clipboard.writeText(pre.textContent);
        b.textContent = 'Copied';
      } catch {
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        b.textContent = 'Selected: copy with your keyboard';
      }
      setTimeout(() => { b.textContent = 'Copy'; }, 2500);
    });
  }
}`;

export function renderHtml(result) {
  const s = summarize(result);
  const { meta, findings, data } = result;
  const P0 = findings.filter((f) => f.severity === 'P0');
  const P1 = findings.filter((f) => f.severity === 'P1');
  const P2 = findings.filter((f) => f.severity === 'P2');
  const speed = P1.filter(isSpeed);
  const rest = P1.filter((f) => !isSpeed(f));
  let codeId = 0;

  const copyBlock = (text, label = 'Prompt for Claude Code') => {
    const id = `code-${++codeId}`;
    return `<div class="code"><div class="code-bar"><span>${esc(label)}</span><button type="button" data-copy="${id}">Copy</button></div><pre id="${id}">${esc(text)}</pre></div>`;
  };
  const cellHtml = (v) => (/^P\d\.\d+(, P\d\.\d+)*$/.test(v) ? v.split(', ').map((r) => `<a href="#${anchor(r)}">${r}</a>`).join(', ') : esc(v));
  const table = (columns, rows, { links = false } = {}) =>
    rows?.length
      ? `<table class="stack"><thead><tr>${columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((v, i) => `<td data-l="${esc(columns[i])}">${links ? cellHtml(String(v ?? '')) : esc(v)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`
      : '';
  const findingBlock = (f) => `
<article class="finding" id="${anchor(f.ref)}">
  <div><span class="ref ${f.severity}">${f.ref}</span><h3>${esc(f.title)}</h3></div>
  <div class="body">
    ${f.problem ? `<p><b>Problem:</b> ${esc(f.problem)}</p>` : ''}
    ${f.fix ? `<p><b>Fix:</b> ${esc(f.fix)}</p>` : ''}
    ${f.prompt ? copyBlock(f.prompt) : f.promptNote ? `<p class="note">${esc(f.promptNote)}</p>` : ''}
    ${f.evidence?.rows?.length ? `<details><summary>Evidence: ${plural(f.evidence.rows.length, 'row')}</summary>${table(f.evidence.columns, f.evidence.rows.slice(0, 40))}${f.evidence.rows.length > 40 ? `<p class="note">${f.evidence.rows.length - 40} more rows in findings.json.</p>` : ''}</details>` : ''}
  </div>
</article>`;
  const section = (id, title, count, intro, body) =>
    `<section class="block" id="${id}"><div class="wrap"><div class="head"><h2>${esc(title)}</h2>${count != null ? `<div class="count" aria-hidden="true">${count}</div>` : ''}</div>${intro ? `<p class="intro">${esc(intro)}</p>` : ''}${body}</div></section>`;

  // The picture: P0, P1 and P2 counts as one solid mass, off the right and bottom edges.
  const counts = s.priorities;
  const max = Math.max(1, ...counts.map((p) => p.count));
  const bars = counts
    .map((p) => {
      const h = p.count ? Math.max(30, Math.round((p.count / max) * 94)) : 16;
      const inner = `<span class="n">${p.count}</span><span class="t"><b>${p.sev}</b><span>${esc(p.meaning)}</span></span>`;
      if (!p.count) return `<div class="bar zero" style="--h:${h}%">${inner}</div>`;
      const target = p.sev === 'P1' && !rest.length ? 'p1-speed' : p.sev.toLowerCase();
      return `<a class="bar" style="--h:${h}%" href="#${target}">${inner}</a>`;
    })
    .join('');
  const massLabel = counts.map((p) => `${p.count} ${p.sev}`).join(', ');

  // Key figures: Lighthouse when it ran, otherwise what the run covered.
  const lh = data.lighthouse;
  const figs = [];
  if (s.table) {
    const budget = lh?.budget ?? 80;
    for (const r of s.table) figs.push({ big: r.mobile ?? 'n/a', label: `${r.label}, mobile`, sub: r.desktop != null ? `Desktop ${r.desktop}` : '', hot: r.label === 'Performance' && r.mobile != null && r.mobile < budget });
    const m = lh?.metrics;
    if (m?.lcp?.display) figs.push({ big: m.lcp.display, label: 'Largest paint, mobile', sub: 'Target under 2.5 s', hot: m.lcp.value > 2500 });
    if (m?.tbt?.display) figs.push({ big: m.tbt.display, label: 'Blocking time, mobile', sub: 'Target under 200 ms', hot: m.tbt.value > 200 });
  } else {
    if (data.parity?.oldCount) figs.push({ big: data.parity.oldCount, label: 'Old URLs tested', sub: 'From the live site' });
    figs.push({ big: meta.pages?.preview ?? 0, label: 'Pages checked', sub: meta.migrating ? `${meta.pages?.live ?? 0} on the live site` : '' });
    if (meta.rendered?.length) figs.push({ big: meta.rendered.length, label: 'Pages rendered', sub: 'At 1440, 390 and 320 px' });
    figs.push({ big: meta.requests, label: 'Requests', sub: `In ${Math.round(meta.durationMs / 1000)} seconds` });
  }
  const figsHtml = `<section class="figs"><div class="wrap"><div class="row">${figs
    .map((f) => `<div class="fig"><b${f.hot ? ' class="hot"' : ''}>${esc(f.big)}</b><span>${esc(f.label)}</span>${f.sub ? `<small>${esc(f.sub)}</small>` : ''}</div>`)
    .join('')}</div>${s.table ? `<p>Lighthouse ${esc(lh?.version || '')} on the preview homepage. Scores move a few points between runs.</p>` : meta.ran?.lighthouse === false ? '<p>Lighthouse was not run.</p>' : ''}</div></section>`;

  // Sections, in the launch plan's order.
  const parts = [];
  const nav = [];
  if (P0.length) {
    parts.push(section('p0', 'P0: fix before the DNS switch', P0.length, s.p0Intro, P0.map(findingBlock).join('')));
    nav.push(['p0', `P0 (${P0.length})`]);
  }
  if (speed.length) {
    parts.push(section('p1-speed', 'P1: mobile speed', null, speedTargets(result) || 'Lighthouse was not run, so there are no scores or targets here; these items come from the crawl.', speed.map(findingBlock).join('')));
    nav.push(['p1-speed', `P1 speed (${speed.length})`]);
  }
  if (rest.length) {
    parts.push(section('p1', 'P1: launch week', rest.length, null, rest.map(findingBlock).join('')));
    nav.push(['p1', `P1 (${rest.length})`]);
  }
  if (P2.length) {
    const prompt = p2Prompt(P2);
    parts.push(
      section(
        'p2',
        'P2: polish and hygiene',
        P2.length,
        p2Intro(P2),
        `${table(['Ref', 'Issue', 'Where', 'Fix'], P2.map((f) => [f.ref, f.title, whereOf(f), f.fix]))}${prompt ? copyBlock(prompt, 'One prompt for the P2 items') : ''}`,
      ),
    );
    nav.push(['p2', `P2 (${P2.length})`]);
  }
  if (result.screenshots?.length) {
    const order = ['desktop', 'mobile', 'desktop-dark', 'mobile-dark'];
    const caption = { desktop: 'Desktop, 1440 px', mobile: 'Phone, 390 px', 'desktop-dark': 'Desktop, dark mode', 'mobile-dark': 'Phone, dark mode' };
    const shots = [...result.screenshots].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
    parts.push(
      section(
        'screens',
        'The preview homepage',
        null,
        `As rendered in Chromium during this run.${result.sameInDark?.length ? ' With dark mode on, the page looks the same, so the site has no dark mode of its own.' : ''}`,
        `<div class="shots">${shots.map((x) => `<figure><img src="${esc(x.file)}" alt="Preview homepage, ${esc(caption[x.name] || x.name)}" loading="lazy"><figcaption>${esc(caption[x.name] || x.name)}</figcaption></figure>`).join('')}</div>`,
      ),
    );
    nav.push(['screens', 'Screens']);
  }
  parts.push(section('people', 'Needs a person', null, 'What a crawler cannot check. Do these before or straight after the switch.', `<ul class="plain">${[...result.needsPerson, ...result.notes].map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`));
  nav.push(['people', 'Needs a person']);

  const ld = result.launchDay;
  const stepList = (title, xs) => `<div><h3>${title}</h3><ol>${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>`;
  const dnsRows = data.dns?.rows || [];
  parts.push(
    section(
      'launch-day',
      'Launch-day checklist',
      null,
      null,
      `<div class="steps">${stepList('Before the switch', ld.before)}${stepList('The switch', ld.switch)}${stepList('After the switch', ld.after)}</div>${
        dnsRows.length ? `<h3 style="margin:40px 0 6px">DNS records today</h3><p class="intro">From ${esc(dnsSourceText(data.dns.source))}. Copy every one to the new DNS host before changing nameservers.</p>${table(['Name', 'Type', 'Value'], dnsRows)}` : ''
      }`,
    ),
  );
  nav.push(['launch-day', 'Launch day']);

  const redirects = data.parity?.redirectLines || [];
  const changes = data.parity?.changes || [];
  if (redirects.length || changes.length) {
    parts.push(
      section(
        'redirects',
        'Redirects and changes',
        null,
        null,
        `${redirects.length ? `<p class="intro">Suggested 301s, also written to redirects.txt. Check every line before adding it.</p>${copyBlock(redirects.join('\n'), 'redirects.txt')}` : ''}${
          changes.length ? `<h3 style="margin:32px 0 6px">Changed from the live site</h3><p class="intro">Titles, descriptions and H1s that differ between the live page and its replacement.</p>${table(['Page', 'What', 'Live', 'Preview'], changes.slice(0, 60))}` : ''
        }`,
      ),
    );
    nav.push(['redirects', 'Redirects']);
  }
  parts.push(
    section(
      'coverage',
      'What was checked',
      null,
      null,
      `${result.passes.length ? `<h3 style="margin:8px 0 10px">Passed</h3><ul class="plain">${result.passes.map((p) => `<li>${esc(p.text)}</li>`).join('')}</ul>` : ''}<h3 style="margin:32px 0 6px">Checklist coverage</h3>${table(
        ['Area', 'Item', 'How', 'Result'],
        result.checklist.map((c) => [c.area, c.item, c.how, c.result]),
        { links: true },
      )}<h3 style="margin:32px 0 10px">How this was checked</h3><ul class="plain">${howChecked(result).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`,
    ),
  );
  nav.push(['coverage', 'Coverage']);

  const hosts = meta.migrating ? `preview ${meta.previewHost} against live ${meta.liveHost}` : meta.previewHost;
  const search =
    'A launch fix plan for a website rebuild, made by launch-check. It lists what to fix before and after the domain switch by priority (P0, P1, P2), each with the problem, the fix and a prompt to copy into Claude Code. White page with a large vermilion block chart of the counts, Lighthouse figures, a launch-day checklist and checklist coverage. Also called a pre-launch audit or migration QA report.';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(s.title)}</title>
<meta name="claude:search" content="${esc(search)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;600&family=Sofia+Sans+Condensed:wght@800&display=swap" rel="stylesheet">
<style>${CSS}</style>
</head>
<body id="top">
<header class="hero">
  <div class="hero-text">
    <p class="meta">${esc(meta.date)} · ${esc(hosts)} · launch-check ${esc(meta.version)}</p>
    <h1>${esc(s.title)}</h1>
    <p class="lede">${esc([s.headline, s.dayOneSentence].filter(Boolean).join(' '))}</p>
    ${s.speedSentence ? `<p>${esc(s.speedSentence)}</p>` : ''}
    <p class="note">${esc(s.usingPrompts)}</p>
    ${result.errors.map((e) => `<p class="warn">Warning: ${esc(e)}</p>`).join('')}
  </div>
  <div class="mass" role="img" aria-label="${esc(massLabel)}">${bars}</div>
</header>
${figsHtml}
<nav class="links scroll" aria-label="Sections"><div class="wrap">${nav.map(([id, label]) => `<a href="#${id}">${esc(label)}</a>`).join('')}</div></nav>
<main>
${parts.join('\n')}
</main>
<footer><div class="wrap">Made by launch-check ${esc(meta.version)} on ${esc(meta.date)}. The same report is in report.md, with every finding in findings.json${redirects.length ? ', the suggested 301s in redirects.txt' : ''}${data.parity?.oldPaths?.length ? ' and the live site\u2019s URLs in old-urls.txt' : ''}.</div></footer>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
