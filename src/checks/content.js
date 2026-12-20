// Page content and SEO hygiene: titles, descriptions, headings, alt text, placeholders, dates, links.
import { finding, plural, listText, wherePages, pageName, countWord } from '../findings.js';
import { htmlPages } from '../crawl.js';
import { pathOf } from '../util/url.js';
import { stackOf } from './stack.js';

function groupBy(items, keyOf) {
  const m = new Map();
  for (const it of items) {
    const k = keyOf(it);
    if (!k) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(it);
  }
  return m;
}

const truncate = (s, n = 60) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);

export async function checkContent(ctx) {
  const { preview, render, now = new Date() } = ctx;
  const stack = stackOf(ctx);
  const findings = [];
  const passes = [];
  const pages = htmlPages(preview).filter((p) => !/\/404(\.html)?\/?$/.test(new URL(p.finalUrl).pathname));
  const total = pages.length;
  const at = (p) => pathOf(p.finalUrl);
  const where = (list) => wherePages(list.map(at), total).replace(/^on /, '');
  const add = (f) => findings.push(finding(f));

  // Titles.
  const noTitle = pages.filter((p) => !p.facts.title);
  if (noTitle.length) add({ id: 'title-missing', severity: 'P2', rank: 62, title: 'Pages with no title', where: where(noTitle), problem: `${where(noTitle)} ${noTitle.length === 1 ? 'has' : 'have'} no <title>.`, fix: 'add a unique title to each.' });
  const dupTitles = [...groupBy(pages, (p) => p.facts.title?.trim().toLowerCase()).values()].filter((g) => g.length > 1);
  if (dupTitles.length) {
    const n = dupTitles.reduce((a, g) => a + g.length, 0);
    add({
      id: 'title-duplicate',
      severity: 'P2',
      rank: 63,
      title: 'Pages sharing the same title',
      where: dupTitles.slice(0, 3).map((g) => `"${truncate(g[0].facts.title)}" on ${listText(g.map(at), 3)}`).join('; ') + (dupTitles.length > 3 ? `; ${dupTitles.length - 3} more groups` : ''),
      problem: `${plural(n, 'page')} share ${plural(dupTitles.length, 'title')}, so search results can't tell them apart.`,
      fix: 'a unique title per page, usually from the page or project name.',
      prompt: `These pages share a title:\n\n${dupTitles.map((g) => `"${g[0].facts.title}": ${g.map(at).join(', ')}`).join('\n')}\n\nGive each page a unique title built from its own name (for project and post pages, the entry's title followed by the site name). Don't change H1s or slugs.\n\nVerify: build, then confirm no two HTML files in dist share a <title>.`,
      evidence: { columns: ['Title', 'Pages'], rows: dupTitles.map((g) => [g[0].facts.title, g.map(at).join(', ')]) },
    });
  }
  const longTitles = pages.filter((p) => (p.facts.title || '').length > 60).sort((a, b) => b.facts.title.length - a.facts.title.length);
  if (longTitles.length) {
    add({
      id: 'title-long',
      severity: 'P2',
      rank: 64,
      title: 'Page titles over 60 characters, cut off in Google',
      where: `${plural(longTitles.length, 'page')}; the longest is ${longTitles[0].facts.title.length} characters ("${truncate(longTitles[0].facts.title, 50)}")`,
      problem: `${plural(longTitles.length, 'title')} run past 60 characters.`,
      fix: 'a shorter SEO title per page; the H1 stays.',
      prompt: `For every page whose full <title> is over 60 characters, write a shorter SEO title of 60 or less, keeping the meaning and main keyword. Don't change H1s or slugs. List old and new titles in your summary. Pages: ${longTitles.slice(0, 20).map(at).join(', ')}${longTitles.length > 20 ? ` and ${longTitles.length - 20} more` : ''}.\n\nVerify: build, then report how many pages have a <title> over 60 characters (should be 0).`,
      evidence: { columns: ['Page', 'Length', 'Title'], rows: longTitles.slice(0, 40).map((p) => [at(p), String(p.facts.title.length), p.facts.title]) },
    });
  }

  // Descriptions.
  const noDesc = pages.filter((p) => !p.facts.metaDescription?.trim());
  if (noDesc.length) {
    add({
      id: 'description-missing',
      severity: 'P2',
      rank: 65,
      title: 'No meta description',
      where: where(noDesc),
      problem: `${where(noDesc)} ${noDesc.length === 1 ? 'has' : 'have'} no meta description, so Google writes its own snippet.`,
      fix: 'write one of 120 to 155 characters.',
      prompt: `Write a meta description of 120 to 155 characters for ${listText(noDesc.map(at), 10)}, from the page's existing text with no new claims, and set og:description to match.\n\nVerify: build, then confirm each of those pages has a meta description in that range.`,
      evidence: { columns: ['Page'], rows: noDesc.slice(0, 40).map((p) => [at(p)]) },
    });
  }
  const dupDesc = [...groupBy(pages, (p) => p.facts.metaDescription?.trim().toLowerCase()).values()].filter((g) => g.length > 1);
  if (dupDesc.length) {
    add({
      id: 'description-duplicate',
      severity: 'P2',
      rank: 66,
      title: 'Pages sharing a meta description',
      where: dupDesc.slice(0, 2).map((g) => `${listText(g.map(at), 3)}`).join('; '),
      problem: `${plural(dupDesc.reduce((a, g) => a + g.length, 0), 'page')} reuse ${plural(dupDesc.length, 'description')}.`,
      fix: 'a description written for each page.',
      evidence: { columns: ['Description', 'Pages'], rows: dupDesc.map((g) => [truncate(g[0].facts.metaDescription, 90), g.map(at).join(', ')]) },
    });
  }
  const longDesc = pages.filter((p) => (p.facts.metaDescription || '').length > 160);
  if (longDesc.length) {
    const longest = [...longDesc].sort((a, b) => b.facts.metaDescription.length - a.facts.metaDescription.length)[0];
    add({
      id: 'description-long',
      severity: 'P2',
      rank: 67,
      title: 'Meta descriptions over 160 characters',
      where: `${plural(longDesc.length, 'page')}, up to ${longest.facts.metaDescription.length} characters (${at(longest)})`,
      problem: `${plural(longDesc.length, 'description')} will be cut off in results.`,
      fix: 'a 120 to 155 character SEO description.',
      prompt: `Where a page's meta description is over 160 characters, write an SEO description of 120 to 155 characters from the existing text, with no new claims: ${longDesc.slice(0, 20).map(at).join(', ')}.\n\nVerify: build, then report how many pages have a description over 160 characters (should be 0).`,
    });
  }

  // Headings.
  const noH1 = pages.filter((p) => p.facts.h1s.length === 0);
  if (noH1.length) add({ id: 'h1-missing', severity: 'P2', rank: 68, title: 'Pages with no H1', where: where(noH1), problem: `${where(noH1)} ${noH1.length === 1 ? 'has' : 'have'} no H1, so the page has no main heading for search engines or screen readers.`, fix: 'one H1 per page, usually the page title.' });
  const manyH1 = pages.filter((p) => p.facts.h1s.length > 1);
  if (manyH1.length) add({ id: 'h1-multiple', severity: 'P2', rank: 69, title: 'Pages with more than one H1', where: where(manyH1), problem: `${where(manyH1)}: ${listText(manyH1.slice(0, 2).map((p) => `${at(p)} has ${p.facts.h1s.length}`))}.`, fix: 'keep one H1 and make the others H2s, without changing how they look.' });
  const skips = pages
    .map((p) => {
      const seq = p.facts.headingSeq;
      for (let i = 1; i < seq.length; i++) if (seq[i] > seq[i - 1] + 1) return { p, from: seq[i - 1], to: seq[i] };
      return null;
    })
    .filter(Boolean);
  if (skips.length) add({ id: 'heading-order', severity: 'P2', rank: 70, title: 'Headings skip levels', where: `${listText(skips.slice(0, 3).map((s) => `${at(s.p)} (H${s.from} to H${s.to})`))}${skips.length > 3 ? ` and ${skips.length - 3} more pages` : ''}`, problem: `${plural(skips.length, 'page')} jump heading levels, which makes the outline harder to follow with a screen reader.`, fix: 'use the next level down, and style headings with classes rather than by level.' });

  // Images.
  const noAlt = pages.map((p) => ({ p, imgs: p.facts.images.filter((i) => i.alt === null) })).filter((x) => x.imgs.length);
  if (noAlt.length) {
    const n = noAlt.reduce((a, x) => a + x.imgs.length, 0);
    add({
      id: 'alt-missing',
      severity: 'P2',
      rank: 71,
      title: 'Images without alt text',
      where: `${plural(n, 'image')} on ${listText(noAlt.map((x) => at(x.p)), 3)}`,
      problem: `${plural(n, 'image')} ${n === 1 ? 'has' : 'have'} no alt attribute, so screen readers read the file name.`,
      fix: 'describe each image in alt; use alt="" for purely decorative ones.',
      prompt: `Add alt text to these images: a short description of what each shows, or alt="" if it's decorative.\n\n${noAlt.flatMap((x) => x.imgs.slice(0, 10).map((i) => `${at(x.p)}: ${i.src ? pathOf(i.src) : '(inline image)'}`)).slice(0, 40).join('\n')}\n\nVerify: build, then confirm every <img> on those pages has an alt attribute.`,
      evidence: { columns: ['Page', 'Image'], rows: noAlt.flatMap((x) => x.imgs.map((i) => [at(x.p), i.src ? pathOf(i.src) : '(inline)'])).slice(0, 50) },
    });
  }

  // Social and structured data.
  const noOg = pages.filter((p) => !p.facts.og.image);
  if (noOg.length) {
    const none = noOg.length === total;
    add({
      id: 'og-missing',
      severity: 'P2',
      rank: 72,
      title: none ? 'No share image' : 'Pages with no share image',
      where: none ? 'every page' : where(noOg),
      problem: `${none ? 'no page sets' : `${where(noOg)} ${noOg.length === 1 ? "doesn't set" : "don't set"}`} og:image, so links shared on LinkedIn, Facebook or Slack show no picture.`,
      fix: 'a default 1200 x 630 share image in the layout, overridden per page where there is a better one.',
      prompt: `Add og:image and twitter:image to the shared layout: a default 1200x630 image in public/ (ask me for one if none exists), overridden by the page's own image where it has one (project and post cover images). Use absolute URLs on the production domain.\n\nVerify: build, then confirm every HTML file in dist has an absolute og:image URL.`,
    });
  }
  const home = preview.home?.facts;
  if (home && !home.jsonLd) {
    add({ id: 'schema-missing', severity: 'P2', rank: 73, title: 'No structured data', where: 'homepage', problem: 'the homepage has no JSON-LD, so Google has no structured facts about the business (name, logo, location, profiles).', fix: 'add Organization or LocalBusiness JSON-LD with name, logo, address, phone and sameAs links.' });
  }
  const noLang = pages.filter((p) => !p.facts.lang);
  if (noLang.length) add({ id: 'lang-missing', severity: 'P2', rank: 74, title: 'No page language set', where: where(noLang), problem: `${where(noLang)} ${noLang.length === 1 ? 'has' : 'have'} no lang attribute on <html>, so screen readers may use the wrong voice.`, fix: `set lang on <html> in the layout (en-AU or en).` });
  const noViewport = pages.filter((p) => !p.facts.viewport);
  if (noViewport.length) {
    add({
      id: 'viewport-missing',
      severity: 'P1',
      rank: 34,
      title: 'Pages render as desktop on phones',
      problem: `${where(noViewport)} ${noViewport.length === 1 ? 'has' : 'have'} no viewport meta tag, so phones show a zoomed-out desktop page.`,
      fix: 'add <meta name="viewport" content="width=device-width, initial-scale=1"> to the layout.',
      prompt: `Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the <head> of every layout.\n\nVerify: build, then confirm every HTML file in dist has the tag.`,
    });
  }

  // Placeholder text.
  const placeholders = pages.filter((p) => p.facts.placeholders.length);
  if (placeholders.length) {
    const onHome = placeholders.some((p) => at(p) === '/');
    add({
      id: 'placeholder-text',
      severity: onHome ? 'P0' : 'P1',
      rank: onHome ? 12 : 19,
      title: `Placeholder text is still on ${placeholders.length === 1 ? pageName(at(placeholders[0])) : `${countWord(placeholders.length, { lower: true })} pages`}`,
      phrase: onHome ? 'placeholder text shows on the homepage' : null,
      problem: placeholders
        .slice(0, 4)
        .map((p) => `${at(p)} shows "${p.facts.placeholders[0].match}" ("...${p.facts.placeholders[0].context.trim()}...")`)
        .join('; ') + '.',
      fix: 'replace it with the real copy, or unpublish the page until it exists.',
      prompt: `Placeholder text is still published:\n\n${placeholders.map((p) => `${at(p)}: "${p.facts.placeholders.map((x) => x.match).join('", "')}"`).join('\n')}\n\nFind each in the source or content files. Don't invent copy: list each spot with its surrounding text and ask me for the real wording, or mark the page as a draft so it doesn't build.\n\nVerify: build, then grep -ri "lorem ipsum\\|\\[placeholder" dist/ returns nothing.`,
      evidence: { columns: ['Page', 'Text', 'Context'], rows: placeholders.flatMap((p) => p.facts.placeholders.map((x) => [at(p), x.match, x.context])).slice(0, 30) },
    });
  }

  // Dates.
  const year = now.getFullYear();
  const stale = pages.filter((p) => p.facts.copyrightYear && p.facts.copyrightYear < year);
  if (stale.length) {
    const yrs = [...new Set(stale.map((p) => p.facts.copyrightYear))];
    add({
      id: 'copyright-stale',
      severity: 'P2',
      rank: 75,
      title: 'The copyright year is out of date',
      where: `${stale.length >= total ? 'every page' : where(stale)} (${listText(yrs.map(String))})`,
      problem: `the footer says © ${yrs[0]}; it's ${year}.`,
      fix: 'print the current year at build time.',
      prompt: `Make the footer's copyright year the current year at build time (new Date().getFullYear()) instead of a fixed number.\n\nVerify: build, then confirm the footer shows © ${year}.`,
    });
  }

  // Links that go nowhere.
  const deadLinks = pages
    .map((p) => ({ p, links: p.facts.links.filter((l) => !l.toggle && (l.raw === '#' || l.raw === '' || /^javascript:\s*(void\(0\)|;)?\s*;?$/i.test(l.raw))) }))
    .filter((x) => x.links.length);
  if (deadLinks.length) {
    // One row per link text: a footer "LinkedIn" link on every page is one problem, not twelve.
    const byText = new Map();
    for (const x of deadLinks)
      for (const l of x.links) {
        const t = l.text || '(no text)';
        if (!byText.has(t)) byText.set(t, new Set());
        byText.get(t).add(at(x.p));
      }
    const groups = [...byText].map(([text, ps]) => ({ text, pages: [...ps] }));
    const onPages = (g) => (total > 2 && g.pages.length >= total ? 'on every page' : `on ${listText(g.pages.map(pageName), 3)}`);
    const desc = (g) => `${g.text === '(no text)' ? 'a link with no text' : `"${g.text}"`} ${onPages(g)}`;
    add({
      id: 'links-placeholder',
      severity: 'P2',
      rank: 76,
      title: groups.length === 1 && groups[0].text !== '(no text)' ? `The "${groups[0].text}" link goes nowhere` : 'Links that go nowhere',
      where: listText(groups.map(desc), 3),
      problem: `${listText(groups.map(desc), 3)} ${groups.length === 1 ? 'points' : 'point'} at "#" or nothing.`,
      fix: 'give each its real destination, or make it a button if it opens something.',
      prompt: `These links point at "#" or nothing:\n\n${groups
        .slice(0, 12)
        .map((g) => `${g.text === '(no text)' ? '(link with no text)' : `"${g.text}"`} ${onPages(g)}`)
        .join('\n')}\n\nGive each its real destination (for a social link, the profile URL; ask me if you don't know it). If it opens something on the page, make it a <button>. If it has no destination yet, remove it rather than ship "#".\n\nVerify: build, then search ${stack.astro ? 'dist/' : 'the build output'} for href="#"; it should find nothing.`,
      evidence: { columns: ['Page', 'Link text', 'href'], rows: deadLinks.flatMap((x) => x.links.map((l) => [at(x.p), l.text || '(no text)', l.raw || '(empty)'])).slice(0, 40) },
    });
  }
  const emails = [...new Set(pages.flatMap((p) => p.facts.unlinkedEmails))];
  if (emails.length) {
    add({ id: 'email-unlinked', severity: 'P2', rank: 77, title: "Email addresses aren't clickable", where: listText(emails, 3), problem: `${listText(emails, 3)} appear${emails.length === 1 ? 's' : ''} as plain text.`, fix: 'wrap each in a mailto: link.' });
  }
  if (home && !home.links.some((l) => /privacy/i.test(l.raw) || /privacy/i.test(l.text))) {
    add({ id: 'privacy-missing', severity: 'P2', rank: 78, title: 'No privacy policy link', where: 'homepage', problem: "the homepage doesn't link to a privacy policy. Sites that collect enquiries or run analytics should have one.", fix: 'add a privacy policy page and link it in the footer.' });
  }

  // Webflow animation leftovers, from the HTML alone. The render check takes over when pages were rendered.
  if (!render) {
    const hidden = pages.filter((p) => p.facts.wfHidden > 0 && !p.facts.hasWebflowJs);
    if (hidden.length) findings.push(ixFinding(hidden.map((p) => ({ page: at(p), count: p.facts.wfHidden, how: 'inline style' })), stack));
  }

  const clean = ['title-missing', 'title-duplicate', 'description-missing', 'h1-missing', 'alt-missing', 'placeholder-text'].filter((id) => !findings.some((f) => f.id === id));
  if (total && clean.length === 6) passes.push(`All ${plural(total, 'page')} have a title, description, H1 and alt text, with no placeholder text.`);
  else if (total && !placeholders.length) passes.push(`No placeholder text on ${plural(total, 'page')}.`);
  if (home?.jsonLd) passes.push('The homepage has structured data (JSON-LD).');

  return { findings, passes };
}

// Shared with the render check.
export function ixFinding(items, stack) {
  const n = items.reduce((a, x) => a + x.count, 0);
  return finding({
    id: 'webflow-ix-hidden',
    severity: 'P1',
    rank: 20,
    title: items.length === 1 ? `Content on ${pageName(items[0].page)} stays invisible` : `Content on ${countWord(items.length, { lower: true })} pages stays invisible`,
    where: listText(items.map((x) => pageName(x.page)), 3),
    problem: `${
      n === 1
        ? `an element on ${pageName(items[0].page)} still carries`
        : `${n} elements on ${items.length === 1 ? pageName(items[0].page) : listText(items.map((x) => `${pageName(x.page)} (${x.count})`), 4)} still carry`
    } Webflow's starting style (opacity 0 or hidden) and a data-w-id attribute. The Webflow script that animates ${n === 1 ? 'it' : 'them'} in isn't on the new site, so ${n === 1 ? 'it never appears' : 'they never appear'}.`,
    fix: 'remove the leftover attributes and inline styles, or replace them with an animation that starts visible.',
    prompt: `Find every element in src/ with a data-w-id attribute${items.length ? ` (pages: ${items.map((x) => x.page).join(', ')})` : ''}. Remove data-w-id and any inline style that hides it (opacity: 0, visibility: hidden, or an off-screen transform). If the reveal animation matters, add a CSS one that starts visible and respects prefers-reduced-motion.\n\nVerify: build, then grep -r "data-w-id" src/ dist/ returns nothing, and the content shows with JavaScript disabled.`,
    evidence: { columns: ['Page', 'Hidden elements', 'Found by'], rows: items.map((x) => [x.page, String(x.count), x.how]) },
  });
}
