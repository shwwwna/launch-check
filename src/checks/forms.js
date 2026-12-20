// Forms: whether each one can actually send from the new host, plus spam protection and labels.
import { finding, plural, listText, wherePages, countTitle } from '../findings.js';
import { htmlPages } from '../crawl.js';
import { pathOf, hostOf, stripSlash } from '../util/url.js';
import { mapLimit } from '../util/limit.js';
import { stackOf } from './stack.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLACEHOLDER = /\[\s*placeholder|placeholder|your[\s_-]*(access[\s_-]*)?(key|id|token|form)|x{6,}|changeme|replace[\s_-]*me|\{\{.*\}\}|\[object Object\]|example\.com|^\s*$/i;
const STRONG_PLACEHOLDER = /\[\s*placeholder|your[\s_-]*(access[\s_-]*)?(key|id|token)|x{6,}|changeme|replace[\s_-]*me|\{\{.*\}\}|\[object Object\]/i;
const HONEYPOT = /botcheck|_gotcha|honeypot|^hp[_-]|bot[_-]?field/i;
const SERVICES = /getform\.io|formcarry\.com|usebasin\.com|formsubmit\.co|staticforms\.xyz|formspark\.io|hsforms\.com|api\.hsforms|getsimpleform|form\.taxi|fabform\.io/i;

function isSearch(form) {
  const fields = form.inputs.filter((i) => !['hidden', 'submit', 'button'].includes(i.type));
  return form.method === 'get' && fields.length <= 2 && fields.some((i) => i.type === 'search' || /^(q|s|query|search|keyword)$/i.test(i.name || ''));
}

// Which service a form posts to, and whether its key or ID looks real.
function service(form) {
  const action = form.action || '';
  const byName = new Map(form.inputs.filter((i) => i.name).map((i) => [i.name.toLowerCase(), i]));
  if (/api\.web3forms\.com/i.test(action) || byName.has('access_key')) {
    const value = byName.get('access_key')?.value ?? null;
    return { name: 'Web3Forms', field: 'access key', value, ok: Boolean(value && UUID.test(value.trim())) };
  }
  if (/formspree\.io/i.test(action)) {
    const id = (action.match(/formspree\.io\/(?:f\/)?([^/?#]+)/i) || [])[1] || '';
    return { name: 'Formspree', field: 'form ID', value: id, ok: /^[a-z0-9]{6,12}$/i.test(id) && !PLACEHOLDER.test(id) };
  }
  if (SERVICES.test(action)) return { name: hostOf(action), field: 'endpoint', value: action, ok: !STRONG_PLACEHOLDER.test(action) && !/example\.com/i.test(action) };
  return null;
}

const signature = (f) => `${f.action || ''}|${f.inputs.map((i) => i.name || i.type).sort().join(',')}`;

export async function checkForms(ctx) {
  const { preview, live, fetcher } = ctx;
  const stack = stackOf(ctx);
  const findings = [];
  const passes = [];
  const pages = htmlPages(preview);

  const groups = new Map();
  for (const p of pages) {
    for (const f of p.facts.forms) {
      if (isSearch(f)) continue;
      const sig = signature(f);
      if (!groups.has(sig)) groups.set(sig, { form: f, pages: [] });
      groups.get(sig).pages.push(pathOf(p.finalUrl));
    }
  }
  const all = [...groups.values()];
  const lead = all.filter((g) => g.form.lead || g.form.method === 'post');

  // Same-site endpoints that don't exist.
  const sameSite = lead.filter((g) => g.form.action && preview.toSite(g.form.action) && !service(g.form));
  const endpoint = new Map();
  await mapLimit(sameSite, 4, async (g) => {
    const r = await fetcher.head(preview.toSite(g.form.action));
    endpoint.set(g, r.status);
  });

  const broken = [];
  for (const g of lead) {
    const f = g.form;
    const svc = service(f);
    const hidden = f.inputs.filter((i) => i.type === 'hidden' && i.value && STRONG_PLACEHOLDER.test(i.value));
    if (svc && !svc.ok) broken.push({ g, kind: 'key', svc, why: `posts to ${svc.name}, but the ${svc.field} is ${svc.value ? `still "${svc.value}"` : 'empty'}` });
    else if (hidden.length) broken.push({ g, kind: 'hidden', why: `has a hidden field "${hidden[0].name}" still set to "${hidden[0].value}"` });
    else if (f.netlify && stack.hosting !== 'Netlify') broken.push({ g, kind: 'netlify', why: `uses Netlify Forms (data-netlify), which only work on Netlify, but the site is on ${stack.hostName}` });
    else if (f.webflow && preview.platform !== 'Webflow' && (!f.action || /webflow\.com/i.test(f.action))) broken.push({ g, kind: 'webflow', why: `is a Webflow form, which only sends when the site is hosted on Webflow` });
    else if (endpoint.get(g) === 404) broken.push({ g, kind: 'endpoint', why: `posts to ${pathOf(f.action)}, which returns 404` });
  }

  if (broken.length) {
    const first = broken[0];
    const formPages = [...new Set(broken.flatMap((b) => b.g.pages))];
    const contact = formPages.find((p) => /contact|enquir|quote|book/i.test(p));
    const single = broken.length === 1;
    const where = contact || formPages[0];
    let prompt;
    let fix;
    if (first.kind === 'key' && first.svc.name === 'Web3Forms') {
      const envName = 'PUBLIC_WEB3FORMS_KEY';
      fix = `create a Web3Forms access key for the inbox that should receive enquiries, add it as a ${stack.hostName} environment variable (Production and Preview), redeploy, then send a real test enquiry.`;
      prompt = [
        `The form on ${where} posts to Web3Forms, but access_key is ${first.svc.value ? `"${first.svc.value}"` : 'empty'}, so every submission is rejected.`,
        '',
        stack.astro
          ? `1. Read the key from an environment variable: render import.meta.env.${envName} into the hidden access_key input instead of the hard-coded value.`
          : `1. Read the key from an environment variable (${envName}) at build time and render it into the hidden access_key input instead of the hard-coded value.`,
        `2. Fail the build with a clear message if ${envName} is missing or isn't a UUID, so a placeholder can't ship again.`,
        `3. Add ${envName}= to .env.example. Keep the real key out of the repo; I'll add it in ${stack.cf ? 'Cloudflare Pages > Settings > Environment variables' : `${stack.hostName}'s environment settings`} for Production and Preview.`,
        '',
        `Verify: build without the variable and confirm it fails with that message; build with a test UUID and confirm the rendered access_key matches it. After the real key is added and the site redeployed, send a test enquiry from ${where} and confirm it arrives.`,
      ].join('\n');
    } else if (first.kind === 'netlify') {
      fix = `send the form through a service that works on ${stack.hostName} (Web3Forms or Formspree), or a ${stack.cf ? 'Pages Function' : 'serverless function'}.`;
      prompt = `The form on ${where} uses Netlify Forms, which don't work on ${stack.hostName}. Replace the submission with Web3Forms: post to https://api.web3forms.com/submit with the access key read from an environment variable (PUBLIC_WEB3FORMS_KEY), keep the current fields and success message, add a hidden botcheck honeypot, and remove data-netlify and netlify-honeypot.\n\nVerify: build, confirm the form's action and fields in dist, then send a test enquiry from the preview once the key is set.`;
    } else if (first.kind === 'webflow') {
      fix = 'send the form through a service that works off Webflow (Web3Forms or Formspree), and recreate Webflow\'s success and error messages.';
      prompt = `The form on ${where} is Webflow form markup with no working action, so it can't send off Webflow. Make it post to Web3Forms (https://api.web3forms.com/submit) with the access key read from an environment variable (PUBLIC_WEB3FORMS_KEY). Keep the fields, show a success and an error message without leaving the page, and add a hidden botcheck honeypot.\n\nVerify: build, confirm the form markup in dist, then send a test enquiry from the preview once the key is set.`;
    } else {
      fix = 'set the real value or endpoint, redeploy, then send a real test enquiry.';
      prompt = `The form on ${where} ${first.why}. Find where that value comes from, read it from an environment variable instead of a hard-coded value, and fail the build if it's missing or still a placeholder.\n\nVerify: build, confirm the rendered form has the real value, then send a test enquiry from the preview.`;
    }
    findings.push(
      finding({
        id: 'form-cant-send',
        severity: 'P0',
        rank: 1,
        dayOne: true,
        title: single ? (contact ? 'The contact form can\'t send' : `The form on ${where} can't send`) : `${plural(broken.length, 'form')} can't send`,
        phrase: single && contact ? "the contact form can't send" : `${plural(broken.length, 'form')} can't send`,
        problem: broken.map((b) => `${b.g.pages.length > 1 ? `the form ${wherePages(b.g.pages, pages.length)}` : b.g.pages[0]} ${b.why}`).join('; ') + '. Every enquiry would fail.',
        fix,
        prompt,
        evidence: { columns: ['Form', 'Pages', 'Problem'], rows: broken.map((b) => [b.g.form.id || b.g.form.name || b.g.form.rawAction || '(no id)', b.g.pages.slice(0, 5).join(', '), b.why]) },
      }),
    );
  }

  const ok = lead.filter((g) => !broken.some((b) => b.g === g));
  const unknown = ok.filter((g) => !g.form.action && !service(g.form) && !g.form.netlify);
  if (unknown.length) {
    findings.push(
      finding({
        id: 'form-no-action',
        severity: 'P2',
        rank: 56,
        title: `Can't tell where ${unknown.length === 1 ? 'one form sends' : `${unknown.length} forms send`}`,
        problem: `${listText(unknown.map((g) => g.pages[0]))} ${unknown.length === 1 ? 'has a form' : 'have forms'} with no action, so the sending is done by JavaScript this check can't follow.`,
        fix: 'send one real test enquiry from each before launch.',
      }),
    );
  }

  const noSpam = lead.filter((g) => !g.form.captcha && !g.form.honeypot);
  if (noSpam.length) {
    findings.push(
      finding({
        id: 'form-no-spam',
        severity: 'P2',
        rank: 57,
        title: `${countTitle(noSpam.length, 'form')} ${noSpam.length === 1 ? 'has' : 'have'} no spam protection`,
        problem: `${listText(noSpam.map((g) => g.pages[0]))}: no captcha and no honeypot field, so bots can fill the inbox.`,
        fix: 'add a hidden honeypot field (Web3Forms reads one named botcheck), or Cloudflare Turnstile.',
        prompt: `Add spam protection to the form${noSpam.length === 1 ? '' : 's'} on ${listText(noSpam.map((g) => g.pages[0]))}: a hidden honeypot checkbox${noSpam.some((g) => service(g.form)?.name === 'Web3Forms') ? ' named botcheck (Web3Forms rejects submissions where it is ticked)' : ''}, visually hidden and skipped by keyboard and screen readers.\n\nVerify: build, confirm the field is in the form and invisible, and a normal test submission still arrives.`,
      }),
    );
  }

  const unlabelled = [];
  for (const g of all) {
    const missing = g.form.inputs.filter((i) => !i.labelled && !HONEYPOT.test(i.name || ''));
    if (missing.length) unlabelled.push({ page: g.pages[0], fields: missing.map((i) => i.name || i.type) });
  }
  if (unlabelled.length) {
    findings.push(
      finding({
        id: 'form-labels',
        severity: 'P2',
        rank: 58,
        title: `${countTitle(unlabelled.reduce((n, u) => n + u.fields.length, 0), 'form field')} ${unlabelled.length === 1 && unlabelled[0].fields.length === 1 ? 'has' : 'have'} no label`,
        problem: `${listText(unlabelled.map((u) => `${u.page} (${listText(u.fields, 3)})`))}. Screen readers announce them as unnamed fields; a placeholder isn't a label.`,
        fix: 'give each field a visible label, or an aria-label where the design has none.',
        prompt: `Give every form field on ${listText(unlabelled.map((u) => u.page))} an accessible name: a <label for> where the design shows one, otherwise aria-label matching the placeholder text. Fields: ${unlabelled.map((u) => `${u.page}: ${u.fields.join(', ')}`).join('; ')}.\n\nVerify: build, then confirm every input, select and textarea in those forms has a label or aria-label.`,
      }),
    );
  }

  // Lead forms on the live site whose page no longer has one.
  if (live && !live.error) {
    const previewByPath = new Map();
    for (const rec of preview.pages.values()) {
      if (rec.facts) {
        previewByPath.set(stripSlash(pathOf(rec.url)), rec);
        previewByPath.set(stripSlash(pathOf(rec.finalUrl)), rec);
      }
    }
    const lost = [];
    for (const p of htmlPages(live)) {
      if (!p.facts.forms.some((f) => f.lead && !isSearch(f))) continue;
      const path = stripSlash(pathOf(p.finalUrl));
      const twin = previewByPath.get(path);
      if (twin && !twin.facts.forms.some((f) => f.lead && !isSearch(f))) lost.push(path);
    }
    if (lost.length) {
      findings.push(
        finding({
          id: 'form-missing',
          severity: 'P1',
          rank: 15,
          title: `${countTitle(lost.length, 'page')} lost ${lost.length === 1 ? 'its' : 'their'} form`,
          problem: `${listText(lost)} ${lost.length === 1 ? 'has' : 'have'} an enquiry form on the live site but none on the preview.`,
          fix: 'add the form back, or confirm the page is meant to send people elsewhere.',
        }),
      );
    }
  }

  if (lead.length && !broken.length) passes.push(`${plural(lead.length, 'form')} ${lead.length === 1 ? 'has' : 'have'} a working-looking destination (${listText([...new Set(lead.map((g) => service(g.form)?.name || (g.form.action ? hostOf(g.form.action) : 'script')))])}). Send a real test enquiry before launch.`);

  return { findings, passes, data: { forms: all.map((g) => ({ pages: g.pages, action: g.form.action, service: service(g.form)?.name || null })) } };
}

// Exported for the unit tests.
export { service as formService };
