// The form, the progress list and the result. Everything from the server is set as text, never as markup.
const $ = (id) => document.getElementById(id);
const STEPS = [
  ['live', 'Reading the current site'],
  ['preview', 'Reading the new site'],
  ['render', 'Opening pages in a browser'],
  ['checks', 'Comparing the two'],
];
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const add = (parent, tag, text, cls) => {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  parent.append(el);
  return el;
};

let watching = null; // the scan this page is following

function show(name) {
  for (const id of ['example', 'running', 'failed', 'done']) $(id).hidden = id !== name;
  $('panel').classList.remove('clear');
}
const say = (text) => {
  if ($('status').textContent !== text) $('status').textContent = text;
};
const busy = (on) => {
  $('go').disabled = on;
  $('go').textContent = on ? 'Scanning' : 'Scan both sites';
};

function fieldError(id, text) {
  const line = $(`${id}-error`);
  line.textContent = text || '';
  line.hidden = !text;
  if (id !== 'form') $(id).toggleAttribute('aria-invalid', false);
  if (id !== 'form' && text) $(id).setAttribute('aria-invalid', 'true');
}
const clearErrors = () => ['old', 'new', 'form'].forEach((id) => fieldError(id, ''));

function showRunning(s) {
  show('running');
  $('running-sites').textContent = `${s.old} to ${s.new}`;
  const queued = s.state === 'queued';
  $('running-title').textContent = queued ? 'Waiting to start' : 'Scanning';
  const at = queued ? -1 : STEPS.findIndex(([key]) => key === s.step);
  $('steps').replaceChildren();
  STEPS.forEach(([key, label], i) => {
    const li = add($('steps'), 'li', null, i === at ? 'now' : '');
    add(li, 'span', label);
    const count = key === 'render' ? plural(s.n, 'page') : `${s.n} ${s.n === 1 ? 'address' : 'addresses'}`;
    const right = i < at ? 'Done' : i === at ? (s.n ? count : '…') : '';
    add(li, 'span', right);
  });
  say(queued ? `Waiting to start. ${plural(s.ahead, 'scan')} ahead.` : STEPS[at]?.[1] || 'Scanning');
  if (queued && s.ahead) $('running-title').textContent = `Waiting: ${s.ahead} ahead`;
}

function showFailed(text, s) {
  show('failed');
  $('failed-sites').textContent = s ? `${s.old} to ${s.new}` : '';
  $('failed-why').textContent = text;
  say(`The scan couldn't finish. ${text}`);
}

function showDone({ result: r }) {
  show('done');
  const n = r.blockers;
  $('panel').classList.toggle('clear', n === 0);
  $('done-sites').textContent = `${r.old} to ${r.new}, ${plural(r.pages.live, 'page')} against ${r.pages.preview}`;
  $('count').textContent = n;
  $('count-label').textContent = n === 1 ? 'launch blocker' : 'launch blockers';
  $('clear').hidden = n > 0;
  $('found').replaceChildren();
  for (const f of r.top) {
    const li = add($('found'), 'li');
    add(li, 'h2', f.title);
    add(li, 'p', f.problem[0].toUpperCase() + f.problem.slice(1));
  }
  const hidden = n - r.top.length;
  const later = r.later ? `${plural(r.later, 'smaller item')} can wait until after launch.` : '';
  $('more').textContent = [hidden ? `And ${hidden} more ${hidden === 1 ? 'blocker' : 'blockers'}.` : '', later].filter(Boolean).join(' ');
  $('more').hidden = !$('more').textContent;
  $('notes').replaceChildren();
  for (const t of r.notes) add($('notes'), 'li', t);
  $('next-title').textContent = n ? 'Fix these before you switch' : 'Want a second pair of eyes?';
  $('next-text').textContent = n
    ? 'SN Studio can send you the full list with a fix for each one, or make the fixes for you. Copy this result into the message to get a quote.'
    : 'SN Studio can go through the rest of the list with you, or handle the switch. Copy this result into the message to get a quote.';
  $('copy').onclick = async () => {
    const lines = [`Launch check: ${r.old} to ${r.new}`, `${n} ${n === 1 ? 'launch blocker' : 'launch blockers'}`, ...r.top.map((f, i) => `${i + 1}. ${f.title}`)];
    if (hidden) lines.push(`And ${hidden} more.`);
    lines.push(location.href);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      $('copy').textContent = 'Copied';
    } catch {
      $('copy').textContent = "Couldn't copy";
    }
    setTimeout(() => ($('copy').textContent = 'Copy this result'), 2000);
  };
  say(`Scan finished. ${n} ${n === 1 ? 'launch blocker' : 'launch blockers'}.`);
}

// Asks for the scan's state until it ends. Short network drops are retried.
async function follow(id) {
  watching = id;
  busy(true);
  let misses = 0;
  while (watching === id) {
    let s;
    try {
      const res = await fetch(`/api/scans/${id}`);
      s = await res.json();
      if (res.status === 404) {
        showFailed(s.error);
        break;
      }
      if (!res.ok) throw new Error(s.error);
      misses = 0;
    } catch {
      if (++misses > 5) {
        showFailed("We lost the connection. Reload this page to pick the scan up again.");
        break;
      }
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    if (watching !== id) return;
    if (!$('old').value) $('old').value = s.old;
    if (!$('new').value) $('new').value = s.new;
    if (s.state === 'done') {
      showDone(s);
      break;
    }
    if (s.state === 'failed') {
      showFailed(s.error, s);
      break;
    }
    showRunning(s);
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (watching === id) busy(false);
}

// On a phone the panel is below the form.
const toPanel = () => matchMedia('(max-width: 860px)').matches && $('panel').scrollIntoView();
const idFromPath = () => /^\/r\/([\w-]{16})$/.exec(location.pathname)?.[1];

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  clearErrors();
  busy(true);
  let answer;
  try {
    const res = await fetch('/api/scans', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ old: $('old').value, new: $('new').value }) });
    answer = await res.json();
  } catch {
    answer = { error: "The scan didn't start. Check your connection and try again." };
  }
  if (!answer.id) {
    busy(false);
    fieldError(answer.field || 'form', answer.error);
    if (answer.field) $(answer.field).focus();
    return;
  }
  history.pushState(null, '', `/r/${answer.id}`);
  follow(answer.id);
  $('panel').focus({ preventScroll: true });
  toPanel();
});

function open() {
  watching = null;
  busy(false);
  const id = idFromPath();
  if (!id) return show('example');
  follow(id);
  toPanel();
}
addEventListener('popstate', open);
open();
