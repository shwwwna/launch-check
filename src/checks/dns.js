// DNS for the production domain: where it points today, what has to move for the switch, email authentication.
import { finding, listText } from '../findings.js';
import { platformOfIps, platformOfCname, nsProvider } from '../platforms.js';
import { stackOf } from './stack.js';

const MAIL = [
  ['Google Workspace', /(^|\.)(google|googlemail)\.com$/i, 'include:_spf.google.com'],
  ['Microsoft 365', /\.protection\.outlook\.com$|\.outlook\.com$/i, 'include:spf.protection.outlook.com'],
  ['Zoho Mail', /zoho\.(com|eu|com\.au)$/i, 'include:zoho'],
  ['Fastmail', /messagingengine\.com$/i, 'include:spf.messagingengine.com'],
];

function mailProvider(mx) {
  for (const [name, re, spf] of MAIL) if (mx.some((m) => re.test(m.exchange))) return { name, spf };
  return mx.length ? { name: mx[0].exchange, spf: null } : null;
}

// Records as rows for the launch-day checklist.
export function dnsRows(dns) {
  if (!dns?.ok) return [];
  const { records: R, names } = dns;
  const rows = [];
  const label = { apex: names.apex, www: names.www, dmarc: names.dmarc, dkimGoogle: names.dkimGoogle, dkimMs: names.dkimMs };
  for (const [slot, types] of Object.entries(R)) {
    for (const [type, values] of Object.entries(types)) {
      if (!values?.length) continue;
      for (const v of values) rows.push([label[slot], type, typeof v === 'object' ? `${v.priority} ${v.exchange}` : String(v)]);
    }
  }
  return rows;
}

export async function checkDns(ctx) {
  const { dns, preview, live } = ctx;
  const findings = [];
  const passes = [];
  if (!dns) return { findings, passes, data: null };
  if (!dns.ok) return { findings, passes, data: { error: dns.error, names: dns.names, rows: [] } };
  const stack = stackOf(ctx);
  const { records: R, names } = dns;
  const apexA = R.apex.A || [];
  const ns = R.apex.NS || [];
  const mx = R.apex.MX || [];
  const txt = R.apex.TXT || [];
  const wwwCname = R.www.CNAME || [];
  const provider = nsProvider(ns);
  const mail = mailProvider(mx);
  const apexOn = platformOfIps(apexA) || platformOfCname(R.apex.CNAME || []);
  const wwwOn = platformOfCname(wwwCname) || platformOfIps(R.www.A || []);
  const onCloudflare = provider === 'Cloudflare';
  const newHost = stack.cf ? 'Cloudflare Pages' : stack.hosting;
  const productionWww = /^www\./i.test(ctx.domainInput || '') || (live && !live.error ? /^www\./i.test(new URL(live.origin).host) : Boolean(wwwCname.length));
  const old = apexOn || wwwOn;

  if (old && old.platform !== newHost && !(stack.cf && onCloudflare && old.platform === 'Cloudflare Pages')) {
    const bare = apexOn ? `${names.apex} (no www) points at ${apexOn.platform} (${/^\d/.test(apexOn.value) ? `A record ${apexOn.value}` : `CNAME ${apexOn.value}`})` : `${names.www} points at ${wwwOn.platform} (${wwwOn.value})`;
    const redirectNote = apexOn && productionWww && apexOn.platform === live?.platform ? `, and ${apexOn.platform} does the redirect to www` : '';
    const wwwNote = apexOn && wwwOn && wwwOn.platform === apexOn.platform ? `; www is a CNAME to ${wwwOn.value}` : '';
    const where = `DNS is at ${provider || 'an unknown provider'}${mail ? ` and email is ${mail.name}` : ''}.`;
    const ends = `When the ${old.platform} plan ends, ${apexOn ? 'the bare domain stops working' : 'the site goes down'} unless the records move first.`;
    let fix;
    if (stack.cf && !onCloudflare) {
      fix = `move the nameservers to Cloudflare (free plan), add both domains to the Pages project, and ${productionWww ? 'add a redirect rule from the bare domain to www' : 'redirect www to the bare domain'}. Cloudflare Pages can only serve a bare domain whose DNS is on Cloudflare. Copy every ${provider || 'existing'} record across first${mail ? ', especially MX and the email TXT records' : ''}; steps are in the launch-day checklist.`;
    } else if (stack.cf && onCloudflare) {
      fix = `add both domains to the Pages project (Custom domains); Cloudflare updates the records. Keep the email records unchanged.`;
    } else {
      fix = `at ${provider || 'the DNS host'}, change the bare-domain A record and the www CNAME to the values ${newHost || 'the new host'} gives when you add the domain. Leave MX and TXT records untouched.`;
    }
    findings.push(
      finding({
        id: 'dns-apex-old-platform',
        severity: 'P0',
        rank: 11,
        title: apexOn ? `The bare domain depends on ${apexOn.platform}` : `The domain still points at ${old.platform}`,
        problem: `${bare}${redirectNote}${wwwNote}. ${where} ${ends}`,
        fix,
        prompt: null,
        promptNote: 'No prompt: this is DNS work.',
        evidence: { columns: ['Name', 'Type', 'Value'], rows: dnsRows(dns) },
      }),
    );
  } else if (old && old.platform === newHost) {
    passes.push(`${names.apex} already points at ${newHost}.`);
  }

  // Email authentication.
  if (mx.length) {
    const issues = [];
    const spf = txt.find((t) => /^v=spf1/i.test(t));
    if (!spf) issues.push('no SPF record');
    else if (mail?.spf && !spf.toLowerCase().includes(mail.spf.toLowerCase())) issues.push(`SPF doesn't include ${mail.name} (${mail.spf})`);
    const dmarc = (R.dmarc.TXT || []).find((t) => /^v=DMARC1/i.test(t));
    const policy = dmarc ? ((dmarc.match(/;\s*p\s*=\s*(\w+)/i) || [])[1] || '').toLowerCase() : null;
    if (!dmarc) issues.push('no DMARC record');
    else if (policy === 'none') issues.push('DMARC is p=none (monitoring only)');
    const googleDkim = (R.dkimGoogle.TXT || []).some((t) => /v=DKIM1|p=/i.test(t));
    const msDkim = (R.dkimMs.CNAME || []).length > 0;
    if (mail?.name === 'Google Workspace' && !googleDkim) issues.push('no DKIM record at google._domainkey');
    if (mail?.name === 'Microsoft 365' && !msDkim) issues.push('no DKIM record at selector1._domainkey');
    if (issues.length) {
      findings.push(
        finding({
          id: 'email-auth',
          severity: 'P2',
          rank: 83,
          title: 'Email authentication is incomplete',
          where: listText(issues),
          problem: `${listText(issues)}. ${issues.some((i) => i.includes('DKIM')) ? 'Without DKIM, mail relies on SPF alone, and forwarded messages are more likely to fail checks and land in spam. ' : ''}${policy === 'none' ? "DMARC at p=none reports problems but doesn't stop anyone sending as the domain." : ''}`.trim(),
          fix:
            mail?.name === 'Google Workspace'
              ? 'turn on DKIM in the Google Admin console (Apps > Google Workspace > Gmail > Authenticate email), publish the TXT record it gives, then move DMARC to p=quarantine once the reports look clean. Do this after the nameserver move so it is only done once.'
              : 'publish SPF, DKIM and DMARC records for the mail provider, then tighten DMARC once reports look clean.',
          promptNote: 'No prompt: this is DNS work.',
        }),
      );
    } else {
      passes.push(`Email authentication is in place for ${mail?.name || 'the mail provider'} (SPF, DKIM and DMARC p=${policy}).`);
    }
  }

  const caa = R.apex.CAA || [];
  if (caa.length && stack.cf) {
    findings.push(
      finding({
        id: 'dns-caa',
        severity: 'P2',
        rank: 84,
        title: 'CAA records limit who can issue the certificate',
        where: listText(caa, 3),
        problem: `the domain has CAA records (${listText(caa, 3)}). If they don't allow the certificate authorities Cloudflare uses, the new certificate can't be issued.`,
        fix: "check Cloudflare's certificate authorities are allowed before the switch.",
        promptNote: 'No prompt: this is DNS work.',
      }),
    );
  }

  return { findings, passes, data: { provider, mail: mail?.name || null, apexOn, wwwOn, rows: dnsRows(dns), source: dns.source, names } };
}
