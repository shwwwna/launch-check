// The report as Markdown, in the launch plan's order: summary, P0, P1, P2, then the reference sections.
import { summarize, isSpeed, speedTargets } from './summary.js';

const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ');
const table = (columns, rows, max = 25) => {
  if (!rows?.length) return '';
  const head = `| ${columns.map(cell).join(' | ')} |\n| ${columns.map(() => '---').join(' | ')} |\n`;
  const body = rows
    .slice(0, max)
    .map((r) => `| ${r.map(cell).join(' | ')} |`)
    .join('\n');
  return `${head}${body}${rows.length > max ? `\n\n${rows.length - max} more rows in findings.json.` : ''}\n`;
};
const fence = (text) => {
  const ticks = text.includes('```') ? '````' : '```';
  return `${ticks}text\n${text}\n${ticks}\n`;
};
const sentence = (label, text) => (text ? `${label}: ${text}\n\n` : '');

// The P2 table's Where column: the finding's own, or the first column of its evidence.
export function whereOf(f) {
  if (f.where) return f.where;
  const first = [...new Set((f.evidence?.rows || []).map((r) => r[0]).filter(Boolean))];
  if (!first.length) return '';
  return first.length > 3 ? `${first.slice(0, 2).join(', ')} and ${first.length - 2} more` : first.join(', ').replace(/, ([^,]*)$/, ' and $1');
}

// Where the DNS records came from, as a phrase after "from".
export function dnsSourceText(source) {
  if (source === 'records file') return 'the records file given with --dns-from';
  if (source === 'system DNS') return "this machine's DNS resolver";
  return source || 'DNS';
}

function findingBlock(f) {
  let out = `### ${f.ref} ${f.title}\n\n`;
  out += sentence('Problem', f.problem);
  out += sentence('Fix', f.fix);
  if (f.prompt) out += `Prompt:\n\n${fence(f.prompt)}\n`;
  else if (f.promptNote) out += `${f.promptNote}\n\n`;
  if (f.evidence?.rows?.length) out += `<details><summary>Evidence</summary>\n\n${table(f.evidence.columns, f.evidence.rows, 20)}\n</details>\n\n`;
  return out;
}

export function p2Intro(p2) {
  const covered = p2.filter((f) => f.prompt).length;
  const rest = p2.length - covered;
  let out = `${p2.length} small issue${p2.length === 1 ? '' : 's'}.`;
  if (covered === p2.length) out += p2.length === 1 ? ' The prompt below covers it.' : ' The prompt below covers all of them.';
  else if (covered) out += ` The prompt below covers ${covered}; ${rest === 1 ? 'the other needs' : 'the rest need'} a person.`;
  return out;
}

export function p2Prompt(p2) {
  const withPrompts = p2.filter((f) => f.prompt);
  if (!withPrompts.length) return null;
  return [
    `Work through these small fixes in order. Each ends with its own check. Stop and ask me if one needs a decision.`,
    ...withPrompts.map((f, i) => `${i + 1}. ${f.title} (${f.ref})\n${f.prompt}`),
  ].join('\n\n');
}

export function renderMarkdown(result) {
  const s = summarize(result);
  const { meta, findings } = result;
  const P0 = findings.filter((f) => f.severity === 'P0');
  const P1 = findings.filter((f) => f.severity === 'P1');
  const P2 = findings.filter((f) => f.severity === 'P2');
  const speed = P1.filter(isSpeed);
  const rest = P1.filter((f) => !isSpeed(f));
  let md = `# ${s.title}\n\n${meta.date} · launch-check ${meta.version}\n\n`;

  md += `## Summary\n\n${[s.headline, s.dayOneSentence].filter(Boolean).join(' ')}\n\n`;
  if (s.speedSentence) md += `${s.speedSentence}\n\n`;
  if (s.table) md += table(['Lighthouse, homepage', 'Mobile', 'Desktop'], s.table.map((r) => [r.label, r.mobile ?? 'n/a', r.desktop ?? 'n/a'])) + '\n';
  md += `Priorities\n\n${s.priorities.map((p) => `- ${p.sev}: ${p.meaning} (${p.count} item${p.count === 1 ? '' : 's'}).`).join('\n')}\n\n`;
  md += `${s.usingPrompts}\n\n`;
  for (const e of result.errors) md += `> Warning: ${e}\n\n`;

  if (P0.length) {
    md += `## P0: fix before the DNS switch\n\n${s.p0Intro}\n\n`;
    for (const f of P0) md += findingBlock(f);
  }
  if (speed.length) {
    md += `## P1: mobile speed\n\n${speedTargets(result) || 'Lighthouse was not run, so there are no scores or targets here; these items come from the crawl.'}\n\n`;
    for (const f of speed) md += findingBlock(f);
  }
  if (rest.length) {
    md += `## P1: launch week\n\n`;
    for (const f of rest) md += findingBlock(f);
  }
  if (P2.length) {
    const covered = P2.filter((f) => f.prompt).length;
    md += `## P2: polish and hygiene\n\n${p2Intro(P2)}\n\n`;
    md += table(['Ref', 'Issue', 'Where', 'Fix'], P2.map((f) => [f.ref, f.title, whereOf(f), f.fix]), 100) + '\n';
    const prompt = p2Prompt(P2);
    if (prompt) md += `Prompt:\n\n${fence(prompt)}\n`;
  }

  md += `## Needs a person\n\n${result.needsPerson.map((x) => `- ${x}`).join('\n')}\n${result.notes.map((x) => `- ${x}`).join('\n')}\n\n`;

  const ld = result.launchDay;
  md += `## Launch-day checklist\n\nBefore the switch\n\n${ld.before.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\nThe switch\n\n${ld.switch.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\nAfter the switch\n\n${ld.after.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\n`;
  const dnsRows = result.data.dns?.rows || [];
  if (dnsRows.length) md += `### DNS records today\n\nFrom ${dnsSourceText(result.data.dns.source)}. Copy every one to the new DNS host before changing nameservers.\n\n${table(['Name', 'Type', 'Value'], dnsRows, 60)}\n`;

  const redirects = result.data.parity?.redirectLines || [];
  if (redirects.length) md += `## Suggested redirects\n\nAlso written to redirects.txt. Check every line before adding it.\n\n${fence(redirects.join('\n'))}\n`;
  const changes = result.data.parity?.changes || [];
  if (changes.length) md += `## Changed from the live site\n\nTitles, descriptions and H1s that differ between the live page and its replacement.\n\n${table(['Page', 'What', 'Live', 'Preview'], changes, 60)}\n`;
  if (result.passes.length) md += `## What passed\n\n${result.passes.map((p) => `- ${p.text}`).join('\n')}\n\n`;
  md += `## Checklist coverage\n\n${table(['Area', 'Item', 'How', 'Result'], result.checklist.map((c) => [c.area, c.item, c.how, c.result]), 100)}\n`;
  md += `## How this was checked\n\n${howChecked(result).map((x) => `- ${x}`).join('\n')}\n`;
  return md;
}

export function howChecked(result) {
  const { meta } = result;
  const lines = [];
  if (meta.migrating) lines.push(`Crawled ${meta.pages.live} pages on the live site (${meta.liveOrigin}) and ${meta.pages.preview} on the preview (${meta.previewOrigin}), from the homepage, sitemaps and links${meta.extraUrls ? `, plus ${meta.extraUrls} URLs from the --urls list` : ''}.`);
  else lines.push(`Crawled ${meta.pages.preview} pages on ${meta.previewOrigin} from the homepage, sitemaps and links.`);
  lines.push(`Made ${meta.requests} HTTP requests in ${Math.round(meta.durationMs / 1000)} seconds, following each redirect hop by hop.`);
  if (meta.ran.render) lines.push(`Rendered ${meta.rendered.length} pages in Chromium (${meta.rendered.join(', ')}) at 1440, 390 and 320 px wide, recording console errors, failed requests, blank embeds and sideways scrolling.`);
  else lines.push('Pages were not rendered in a browser this run.');
  if (meta.ran.lighthouse) lines.push(`Ran Lighthouse ${result.data.lighthouse?.version || ''} mobile and desktop on the preview homepage. Scores vary a few points between runs; treat them as a guide.`.replace('  ', ' '));
  else lines.push('Lighthouse was not run.');
  if (meta.ran.dns) lines.push(`Read DNS for ${meta.domain} from ${dnsSourceText(result.data.dns.source)}.`);
  else if (meta.domain) lines.push(`DNS for ${meta.domain} was not checked.`);
  lines.push('Not covered: copy accuracy, real form submissions, consent behaviour, other browsers and real phones, logged-in or form-gated pages. See Needs a person.');
  return lines;
}
