// What the browser saw: blank widgets, console and script errors, failed requests, sideways scrolling.
import { finding, plural, listText, countTitle, pageName } from '../findings.js';
import { htmlPages } from '../crawl.js';
import { pathOf, hostOf } from '../util/url.js';
import { stackOf } from './stack.js';
import { ixFinding } from './content.js';

// Error codes some embeds print when they refuse to render, and what they mean.
const KNOWN_CODES = {
  APP_VIEWS_LIMIT_REACHED: "the Elfsight plan's view limit is used up, so the widget stops rendering until the limit resets or the plan is upgraded",
  APP_IS_NOT_ACTIVE: 'the Elfsight widget is switched off or its subscription has lapsed',
  PROJECT_IS_NOT_ACTIVE: 'the widget provider has deactivated the project',
};
const WIDGET_HOSTS = {
  Elfsight: /elfsight/i,
  Calendly: /calendly/i,
  'Instagram embed': /instagram|cdninstagram/i,
  'X (Twitter) embed': /twitter|twimg|x\.com/i,
  Typeform: /typeform/i,
  'HubSpot form': /hsforms|hubspot/i,
  Juicer: /juicer/i,
  Trustindex: /trustindex/i,
};
const NETWORK_ERROR = /net::ERR_(TUNNEL_CONNECTION_FAILED|PROXY|NAME_NOT_RESOLVED|CONNECTION_REFUSED|CONNECTION_RESET|INTERNET_DISCONNECTED|ADDRESS_UNREACHABLE|TIMED_OUT|CERT)/i;

const codeIn = (text) => (String(text).match(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+){2,}\b/) || [])[0] || null;

export async function checkRender(ctx) {
  const { render, preview } = ctx;
  const stack = stackOf(ctx);
  const findings = [];
  const passes = [];
  if (!render?.length) return { findings, passes };
  const origin = preview.origin;
  const previewHost = new URL(origin).host;
  const at = (url) => pathOf(url);
  const rendered = render.length;

  // Blank widgets, grouped by widget and the heading above it.
  const widgets = new Map();
  const usedCodes = new Set();
  for (const r of render) {
    for (const [vpName, v] of Object.entries(r.views)) {
      if (!['desktop', 'mobile'].includes(vpName) || !v.probe?.widgets) continue;
      for (const w of v.probe.widgets) {
        if (!w.empty) continue;
        const key = `${w.name}|${w.label || ''}|${w.inFooter}|${w.inHeader}`;
        if (!widgets.has(key)) widgets.set(key, { ...w, pages: new Set(), codes: new Set(), unreachable: new Set() });
        const entry = widgets.get(key);
        entry.pages.add(at(r.url));
        const hostRe = WIDGET_HOSTS[w.name];
        for (const e of [...v.consoleErrors.map((c) => c.text), ...v.pageErrors]) {
          const code = codeIn(e);
          if (code && (KNOWN_CODES[code] || (hostRe && hostRe.test(e)))) entry.codes.add(code);
        }
        for (const f of v.failed) {
          if (hostRe && hostRe.test(f.url) && f.error && NETWORK_ERROR.test(f.error)) entry.unreachable.add(hostOf(f.url));
        }
      }
    }
  }
  for (const w of widgets.values()) {
    const pagesList = [...w.pages];
    const everywhere = rendered > 1 && pagesList.length >= rendered;
    const place = w.inFooter ? 'footer' : w.inHeader ? 'header' : null;
    const section = w.label ? `${place ? `${place} ` : ''}${w.label} section` : place ? `${place} ${w.name} widget` : `${w.name} widget`;
    const codes = [...w.codes];
    codes.forEach((c) => usedCodes.add(c));
    if (!codes.length && w.unreachable.size) {
      findings.push(
        finding({
          id: 'widget-unreachable',
          severity: 'P2',
          rank: 79,
          title: `Couldn't load the ${w.name} widget from this machine`,
          problem: `the ${section} stayed empty because ${listText([...w.unreachable])} couldn't be reached from the machine running this check. It may work on a normal connection.`,
          fix: `open ${pagesList[0]} in a normal browser and confirm the widget renders.`,
        }),
      );
      continue;
    }
    const sitewide = everywhere || Boolean(place);
    const meaning = codes.map((c) => KNOWN_CODES[c]).find(Boolean);
    const isElfsight = w.name === 'Elfsight';
    findings.push(
      finding({
        id: sitewide ? 'widget-blank' : 'widget-blank-page',
        severity: sitewide ? 'P0' : 'P1',
        rank: sitewide ? 10 : 21,
        title: `The ${section} is blank`,
        problem: `the ${w.name} widget ${codes.length ? `fails with ${listText(codes)}` : 'renders nothing'}, leaving an empty block${w.label ? ` under "${w.label}"` : ''} ${everywhere ? 'on every page' : `on ${listText(pagesList, 3)}`}.${meaning ? ` That code means ${meaning}.` : ''}`,
        fix: isElfsight
          ? 'decide whether to keep Elfsight (upgrade the plan) or replace the widget with a static section; either way, never leave an empty block.'
          : `fix or remove the ${w.name} embed, and make the section hide itself when the embed fails.`,
        prompt: isElfsight
          ? `The ${section} is an Elfsight widget that renders empty${codes.length ? ` (console: ${codes.join(', ')})` : ''}.\n\nAsk me first which way to go:\nA. Keep Elfsight: I upgrade the plan, and you change no code.\nB. Replace it: build a static component that shows six recent images from src/assets/${w.label ? w.label.toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'feed'}/ in a grid, each linking to the profile, then remove the Elfsight script and container.\n\nEither way, make the section disappear if it has no content, so a failed embed never leaves a blank block.\n\nVerify: load ${pageName(pagesList[0])} at 390px and 1440px wide and confirm the section shows images (or is absent), with no Elfsight errors in the console.`
          : `The ${w.name} embed in the ${section} renders empty${codes.length ? ` (console: ${codes.join(', ')})` : ''} on ${listText(pagesList, 3)}. Find out why (script blocked, account inactive, wrong ID), fix it or remove the embed, and make the section hide itself when the embed has no content.\n\nVerify: load ${pageName(pagesList[0])} at 390px and 1440px wide and confirm the section renders, with no errors from ${w.name} in the console.`,
        evidence: { columns: ['Page', 'Widget', 'Element'], rows: pagesList.map((p) => [p, w.name, w.selector]) },
      }),
    );
  }

  // Console errors and uncaught exceptions from the site's own code.
  const consoleErrors = new Map();
  const pageErrors = new Map();
  const failedOwn = new Map();
  const failedThird = new Map();
  const unreachable = new Map();
  for (const r of render) {
    for (const v of Object.values(r.views)) {
      for (const c of v.consoleErrors) {
        if (/^Failed to load resource/i.test(c.text)) continue;
        const code = codeIn(c.text);
        if (code && usedCodes.has(code)) continue;
        const own = !c.source || hostOf(c.source) === previewHost;
        if (!own) continue;
        const k = c.text.slice(0, 160);
        if (!consoleErrors.has(k)) consoleErrors.set(k, { text: c.text, source: c.source, pages: new Set() });
        consoleErrors.get(k).pages.add(at(r.url));
      }
      for (const e of v.pageErrors) {
        const code = codeIn(e);
        if (code && usedCodes.has(code)) continue;
        const k = e.slice(0, 160);
        if (!pageErrors.has(k)) pageErrors.set(k, { text: e, pages: new Set() });
        pageErrors.get(k).pages.add(at(r.url));
      }
      for (const f of v.failed) {
        if (/\/favicon\.ico$/.test(f.url)) continue;
        const own = hostOf(f.url) === previewHost;
        const target = own ? failedOwn : f.error && NETWORK_ERROR.test(f.error) ? unreachable : failedThird;
        const k = f.url.split('?')[0];
        if (!target.has(k)) target.set(k, { url: f.url, status: f.status || null, error: f.error || null, type: f.type, pages: new Set() });
        target.get(k).pages.add(at(r.url));
      }
    }
  }

  if (pageErrors.size || consoleErrors.size) {
    const list = [...pageErrors.values()].map((e) => ({ ...e, kind: 'Uncaught error' })).concat([...consoleErrors.values()].map((e) => ({ ...e, kind: 'Console error' })));
    findings.push(
      finding({
        id: pageErrors.size ? 'page-errors' : 'console-errors',
        severity: 'P1',
        rank: 22,
        title: `${countTitle(list.length, 'JavaScript error')} on the new site`,
        problem: `${listText(list.slice(0, 3).map((e) => `"${e.text.slice(0, 120)}" (${listText([...e.pages], 2)})`), 3)}. Errors like these can stop menus, forms or animations from working.`,
        fix: 'fix each error at its source.',
        prompt: `Fix these JavaScript errors seen in the browser console on the preview:\n\n${list
          .slice(0, 10)
          .map((e) => `${e.kind} on ${[...e.pages].slice(0, 3).join(', ')}: ${e.text.slice(0, 300)}${e.source ? ` (${pathOf(e.source)})` : ''}`)
          .join('\n')}\n\nVerify: run the site locally, load each page with DevTools open, and confirm the console shows no errors.`,
        evidence: { columns: ['Kind', 'Message', 'Pages'], rows: list.slice(0, 30).map((e) => [e.kind, e.text.slice(0, 200), [...e.pages].slice(0, 4).join(', ')]) },
      }),
    );
  } else {
    passes.push(`No JavaScript errors from the site's own code on ${plural(rendered, 'rendered page')}.`);
  }

  const failed = [...failedOwn.values(), ...failedThird.values()];
  if (failed.length) {
    findings.push(
      finding({
        id: 'failed-requests',
        severity: 'P1',
        rank: 23,
        title: `${countTitle(failed.length, 'request')} fail${failed.length === 1 ? 's' : ''} while pages load`,
        problem: `${listText(failed.slice(0, 4).map((f) => `${hostOf(f.url) === previewHost ? pathOf(f.url) : f.url} (${f.status || f.error})`), 4)}.`,
        fix: 'restore or remove each file the pages ask for.',
        prompt: `These requests fail when the preview pages load:\n\n${failed
          .slice(0, 20)
          .map((f) => `${f.url} (${f.status || f.error}, ${f.type}) on ${[...f.pages].slice(0, 3).join(', ')}`)
          .join('\n')}\n\nFind what requests each one and restore the file, fix the URL, or remove the reference.\n\nVerify: load those pages with DevTools Network open and confirm no failed requests.`,
        evidence: { columns: ['URL', 'Result', 'Type', 'Pages'], rows: failed.slice(0, 40).map((f) => [f.url, String(f.status || f.error), f.type, [...f.pages].slice(0, 3).join(', ')]) },
      }),
    );
  }
  if (unreachable.size) {
    const hosts = [...new Set([...unreachable.values()].map((f) => hostOf(f.url)))];
    findings.push(
      finding({
        id: 'third-party-unreachable',
        severity: 'P2',
        rank: 80,
        title: `${countTitle(hosts.length, 'third-party host')} couldn't be reached from this machine`,
        problem: `${listText(hosts, 5)}. The network this check ran on may block ${hosts.length === 1 ? 'it' : 'them'}, so this may not affect visitors.`,
        fix: 'load the pages on a normal connection and confirm these load.',
        evidence: { columns: ['URL', 'Error'], rows: [...unreachable.values()].slice(0, 30).map((f) => [f.url, f.error]) },
      }),
    );
  }

  // Sideways scrolling on phones.
  const overflow = [];
  for (const r of render) {
    for (const vpName of ['mobile', 'small']) {
      const p = r.views[vpName]?.probe;
      if (p && p.overflow > 1) overflow.push({ page: at(r.url), width: p.viewport, by: p.overflow, culprit: p.culprit?.selector || null });
    }
  }
  if (overflow.length) {
    const pagesList = [...new Set(overflow.map((o) => o.page))];
    const culprits = [...new Set(overflow.map((o) => o.culprit).filter(Boolean))];
    const byPage = pagesList.map((page) => overflow.filter((o) => o.page === page));
    const pageText = (os) =>
      `${pageName(os[0].page)} is ${os[0].by}px wider than a ${os[0].width}px screen${os.length > 1 ? ` (${os.slice(1).map((o) => `${o.by}px at ${o.width}px`).join(', ')})` : ''}`;
    findings.push(
      finding({
        id: 'mobile-overflow',
        severity: 'P1',
        rank: 24,
        title: `${pagesList.length === 1 ? (pagesList[0] === '/' ? 'The homepage' : pagesList[0]) : countTitle(pagesList.length, 'page')} scroll${pagesList.length === 1 ? 's' : ''} sideways on phones`,
        where: listText(pagesList.map(pageName), 3),
        problem: `${listText(byPage.map(pageText), 3)}${culprits.length ? `; the element sticking out is ${listText(culprits.map((c) => `<${c}>`), 3)}` : ''}. Visitors can drag the page sideways while scrolling.`,
        fix: 'constrain the element to the screen width.',
        prompt: `On ${listText(pagesList.map(pageName))}, the page is wider than the screen at ${listText([...new Set(overflow.map((o) => `${o.width}px`))])}${culprits.length ? `; the element sticking out is ${listText(culprits.map((c) => `<${c}>`))}` : ''}. Fix the element's width (max-width: 100%, flexible grid tracks, or wrapping long words and URLs). Don't hide the overflow on <body> or <html>.\n\nVerify: open the page at 320px and 390px wide; document.documentElement.scrollWidth must equal clientWidth.`,
        evidence: { columns: ['Page', 'Screen', 'Too wide by', 'Element'], rows: overflow.map((o) => [o.page, `${o.width}px`, `${o.by}px`, o.culprit || '']) },
      }),
    );
  } else {
    passes.push(`No sideways scrolling at 320px or 390px on ${plural(rendered, 'rendered page')}.`);
  }

  // Webflow animation leftovers: computed styles on rendered pages, HTML alone for the rest.
  const renderedPaths = new Set(render.map((r) => at(r.url)));
  const ix = [];
  for (const r of render) {
    const hidden = new Set();
    for (const v of Object.values(r.views)) (v.probe?.ixHidden || []).forEach((s) => hidden.add(s));
    if (hidden.size) ix.push({ page: at(r.url), count: hidden.size, how: 'rendered page' });
  }
  for (const p of htmlPages(preview)) {
    const path = pathOf(p.finalUrl);
    if (renderedPaths.has(path) || !p.facts.wfHidden || p.facts.hasWebflowJs) continue;
    ix.push({ page: path, count: p.facts.wfHidden, how: 'inline style' });
  }
  if (ix.length) findings.push(ixFinding(ix, stack));

  return { findings, passes, data: { rendered: render.map((r) => at(r.url)) } };
}
