// Nimbus Fibre: a fictional home-broadband provider's help centre.
// Customers signed in through the backup sign-in can use everything, like a normal sign-in.
import crypto from 'node:crypto';
import { createDemoApp } from '../lib/demo-app-kit.js';

const tickets = new Map(); // sub -> [ticket]
let nextId = 20418;
const REPLIES = {
  slow: ['Thanks for flagging this. I can see your line synced at full speed this morning, so let’s check the Wi-Fi side. Could you run a speed test with your laptop close to the router and tell me the result?', 'That helps. I’ve refreshed your connection profile from our side. Please restart the router once (power off for 10 seconds) and let me know how it looks.'],
  down: ['Sorry you’re offline. I’ve checked your area and there’s no outage reported. Are the lights on your router green or red?', 'Thanks. I’ve sent a reset signal to your router. It takes about two minutes to come back.'],
  billing: ['Happy to help with your bill. I can see this month’s invoice for ₹999 was paid on the 3rd. What looks wrong to you?', 'Got it. I’ve raised this with the billing team and you’ll get an email within one working day.'],
  router: ['Sure. For the new router, connect to the network name printed on the sticker underneath, then open 192.168.1.1. Want me to walk you through changing the Wi-Fi name?', 'Great. Under Wireless → Basic, change the name and password, then press Save. Your devices will need to reconnect.'],
  other: ['Thanks for getting in touch. An engineer from our team is looking at this now.', 'Thanks, that’s noted. I’ll update this ticket as soon as I have news.'],
};
const TOPICS = { slow: 'Slow internet', down: 'No connection', billing: 'Billing', router: 'Router setup', other: 'Something else' };

function list(sub) {
  if (!tickets.has(sub)) {
    const at = Date.now() - 9 * 86400000;
    tickets.set(sub, [{
      id: nextId++, topic: 'router', subject: 'Wi-Fi name change', status: 'Resolved', at,
      messages: [
        { from: 'you', text: 'How do I change my Wi-Fi name?', at },
        { from: 'agent', name: 'Kavya', text: REPLIES.router[0], at: at + 240000 },
        { from: 'you', text: 'Done, thanks!', at: at + 900000 },
      ],
    }]);
  }
  return tickets.get(sub);
}
function scheduleReply(t, delay = 3500) {
  const n = t.messages.filter((m) => m.from === 'agent').length;
  const lines = REPLIES[t.topic] || REPLIES.other;
  t.typing = Date.now() + delay;
  setTimeout(() => {
    t.messages.push({ from: 'agent', name: 'Kavya', text: lines[Math.min(n, lines.length - 1)], at: Date.now() });
    t.typing = 0;
    if (t.status === 'Open') t.status = 'In progress';
  }, delay);
}
const view = (t) => ({ ...t, typing: t.typing > Date.now() });

const kit = createDemoApp('support', {
  page,
});

kit.get('/api/home', ({ s }) => ({
  plan: { name: 'Fibre 300', speed: 300, price: 999 },
  router: { online: true, since: Date.now() - 12 * 86400000 - 5 * 3600000 },
  contactEmail: s.email,
  tickets: list(s.sub).map(({ messages, ...t }) => ({ ...t, last: messages[messages.length - 1]?.text })),
}));

kit.get('/api/tickets/*', ({ s, path }) => {
  const t = list(s.sub).find((x) => String(x.id) === path.split('/').pop());
  return t ? { ticket: view(t) } : { error: 'Ticket not found.' };
});

kit.post('/api/tickets', ({ s, body }) => {
  const topic = TOPICS[body.topic] ? body.topic : 'other';
  const text = String(body.message || '').trim().slice(0, 1000);
  if (!text) return { error: 'Tell us a little about the problem.' };
  const t = {
    id: nextId++, topic, subject: TOPICS[topic], status: 'Open', at: Date.now(),
    messages: [{ from: 'you', text, at: Date.now() }],
  };
  list(s.sub).unshift(t);
  scheduleReply(t);
  kit.report('ticket', { email: s.email, via: s.idp });
  return { ticket: view(t) };
});

kit.post('/api/tickets/*', ({ s, body, path }) => {
  const id = path.split('/')[3];
  const t = list(s.sub).find((x) => String(x.id) === id);
  if (!t) return { error: 'Ticket not found.' };
  const text = String(body.text || '').trim().slice(0, 1000);
  if (!text) return { error: 'Write a message first.' };
  t.messages.push({ from: 'you', text, at: Date.now() });
  if (t.status === 'Resolved') t.status = 'Open';
  scheduleReply(t, 2500 + crypto.randomInt(0, 1500));
  return { ticket: view(t) };
});

kit.post('/api/speedtest', () => ({
  down: Math.round(270 + Math.random() * 45), up: Math.round(240 + Math.random() * 60), ping: Math.round(3 + Math.random() * 6),
}));

kit.post('/api/contact-email', ({ s, body }) => {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(body.email || ''))) return { error: 'Enter a valid email address.' };
  kit.report('contact_email_changed', { email: s.email });
  return { contactEmail: body.email };
});

function page() {
  return {
    title: 'Nimbus Fibre · help centre',
    favicon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='9' fill='%235B3DF5'/%3E%3Ccircle cx='11' cy='18' r='5' fill='%23fff'/%3E%3Ccircle cx='18' cy='14' r='6.5' fill='%23fff'/%3E%3Ccircle cx='23' cy='19' r='4' fill='%23fff'/%3E%3C/svg%3E",
    css: CSS, body: BODY, js: JS,
  };
}

const CSS = `
:root{--brand:#5B3DF5;--brand-ink:#fff;--ink:#1B1640;--muted:#625D80;--line:#E4E0F5;--surface:#fff;--page:#F6F4FF;--lilac:#EDE9FF;
  --signal:#1F9D63;--radius:16px;--font:ui-rounded,"SF Pro Rounded","Nunito","Avenir Next",system-ui,sans-serif}
header.nb{background:var(--surface);border-bottom:1px solid var(--line)}
.nb-in{max-width:1100px;margin:0 auto;padding:12px 24px;display:flex;align-items:center;gap:28px}
.word{display:flex;align-items:center;gap:9px;text-decoration:none;font-weight:800;font-size:21px;letter-spacing:-.02em;color:var(--ink)}
.word svg{width:32px;height:32px}
header.nb nav{display:flex;gap:6px;flex:1}
header.nb nav button{background:none;border:0;border-radius:999px;padding:8px 14px;font:600 15px var(--font);color:var(--muted);cursor:pointer}
header.nb nav button[aria-selected=true]{background:var(--lilac);color:var(--brand)}
main{max-width:1100px;margin:0 auto;padding:24px 24px 50px}
[data-kit=banner]:not(:empty){margin-bottom:18px}
.ask{background:var(--ink);color:#fff;border-radius:24px;padding:34px 36px;margin-bottom:22px}
.ask h1{margin:0 0 14px;font-size:34px;letter-spacing:-.02em}
.ask input{width:100%;max-width:640px;padding:15px 20px;border-radius:999px;border:0;font:17px var(--font)}
.ask p{margin:12px 0 0;opacity:.75;font-size:14px}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:20px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:22px}
.card h2{margin:0 0 4px;font-size:19px}
.status{display:flex;align-items:center;gap:10px;margin:10px 0 18px;font-weight:600}
.status i{width:12px;height:12px;border-radius:50%;background:var(--signal);box-shadow:0 0 0 0 rgba(31,157,99,.5);animation:ring 2s infinite}
@keyframes ring{70%{box-shadow:0 0 0 10px rgba(31,157,99,0)}}
.gauge{display:flex;align-items:center;gap:22px}
.gauge svg{width:180px;height:110px}
.gauge .track{stroke:var(--lilac)}.gauge .val{stroke:var(--brand);transition:stroke-dashoffset 1.6s cubic-bezier(.2,.8,.2,1)}
.gauge .num{font:800 30px var(--font);fill:var(--ink)}.gauge .lbl{font:600 11px var(--font);fill:var(--muted)}
.gauge dl{margin:0;display:grid;grid-template-columns:auto auto;gap:4px 14px;font-size:14px}.gauge dt{color:var(--muted)}.gauge dd{margin:0;font-weight:700}
.tickets .t{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:12px 4px;border-top:1px solid var(--line);cursor:pointer}
.tickets .t:hover{background:var(--page)}.tickets .t p{margin:2px 0 0;color:var(--muted);font-size:13px;max-width:44ch;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pill{font-size:12px;font-weight:700;border-radius:999px;padding:3px 10px;white-space:nowrap}
.pill.Open{background:var(--lilac);color:var(--brand)}.pill.In{background:#FFF1D6;color:#8A5A00}.pill.Resolved{background:#E2F5EC;color:var(--signal)}
.faq details{border-top:1px solid var(--line);padding:12px 2px}.faq summary{font-weight:600;cursor:pointer}.faq p{color:var(--muted);margin:8px 0 0}
.thread{display:flex;flex-direction:column;gap:10px;max-height:52vh;overflow:auto;padding:6px 2px 10px}
.msg{max-width:78%;padding:10px 14px;border-radius:18px;font-size:15px;line-height:1.45}
.msg.you{align-self:flex-end;background:var(--brand);color:#fff;border-bottom-right-radius:6px}
.msg.agent{align-self:flex-start;background:var(--lilac);border-bottom-left-radius:6px}
.msg small{display:block;font-size:11px;opacity:.7;margin-top:4px}
.typing{align-self:flex-start;background:var(--lilac);border-radius:18px;padding:12px 16px;display:flex;gap:4px}
.typing i{width:7px;height:7px;border-radius:50%;background:var(--muted);animation:dot 1s infinite}.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}
@keyframes dot{50%{transform:translateY(-4px);opacity:.4}}
.compose{display:flex;gap:8px;border-top:1px solid var(--line);padding-top:12px}.compose input{flex:1;padding:11px 14px;border-radius:999px;border:1px solid var(--line);font:15px var(--font)}
.back{background:none;border:0;color:var(--brand);font:600 15px var(--font);cursor:pointer;padding:0;margin-bottom:12px}
footer.demo{max-width:1100px;margin:0 auto;padding:0 24px 30px}
@media(max-width:820px){.cols{grid-template-columns:1fr}header.nb nav{display:none}.ask h1{font-size:26px}}
`;

const BODY = `
<header class="nb"><div class="nb-in">
  <a class="word" href="/"><svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#5B3DF5"/><circle cx="11" cy="18" r="5" fill="#fff"/><circle cx="18" cy="14" r="6.5" fill="#fff"/><circle cx="23" cy="19" r="4" fill="#fff"/></svg>nimbus fibre</a>
  <nav id="nav"><button data-v="home" aria-selected="true">Help centre</button><button data-v="tickets" aria-selected="false">My tickets</button><button data-v="account" aria-selected="false">Account</button></nav>
  <div data-kit="account"></div>
</div></header>
<main><div data-kit="banner"></div><div id="view"></div></main>
<footer class="demo" data-kit="demo-nav"></footer>
`;

const JS = `
const $ = (id) => document.getElementById(id);
const { esc } = Kit;
const ARTICLES = [
  ['My internet is slow', 'Run a speed test next to the router. If it’s close to your plan speed, the slowdown is Wi-Fi: move the router somewhere open and high, away from microwaves.'],
  ['The router lights are red', 'Red means the fibre line isn’t connected. Check the green cable is clicked in at both ends, then restart the router. If it stays red, open a ticket.'],
  ['Change my Wi-Fi name or password', 'Connect to your network, open 192.168.1.1 and sign in with the password on the router sticker. Go to Wireless → Basic.'],
  ['Pay or download my bill', 'Bills are issued on the 1st and paid by autopay on the 3rd. You can download every bill from Account.'],
  ['Moving house', 'Tell us at least 10 days before you move. We’ll check fibre at your new address and book an engineer.'],
  ['Upgrade my plan', 'You can move to Fibre 500 or Fibre 1000 at any time. The new speed starts within 30 minutes.'],
];
const TOPICS = [['slow', 'Slow internet'], ['down', 'No connection'], ['billing', 'Billing'], ['router', 'Router setup'], ['other', 'Something else']];
let home = null, view = 'home', openTicket = null, poll = null;
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; };

function setNav() { document.querySelectorAll('#nav [data-v]').forEach((b) => b.setAttribute('aria-selected', b.dataset.v === view)); }
$('nav').onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; view = b.dataset.v; openTicket = null; setNav(); render(); };

async function load() {
  if (Kit.session && Kit.session.loggedIn) { const r = await Kit.api('GET', '/api/home'); if (r.ok) home = r.data; } else home = null;
  render();
}
function faq(q) {
  const list = ARTICLES.filter(([t, b]) => !q || (t + ' ' + b).toLowerCase().includes(q));
  return list.length ? list.map(([t, b]) => '<details><summary>' + esc(t) + '</summary><p>' + esc(b) + '</p></details>').join('') : '<p class="k-muted">No articles match. Open a ticket and we’ll help directly.</p>';
}
function render() {
  clearInterval(poll);
  if (openTicket) return renderTicket();
  const s = Kit.session || {};
  if (view !== 'home' && !s.loggedIn) { $('view').innerHTML = '<div class="card"><h2>Sign in to see this</h2><p class="k-muted">Your tickets and account details are here.</p><a class="k-btn" href="/login">Sign in</a></div>'; return; }
  if (view === 'tickets') return renderTickets();
  if (view === 'account') return renderAccount();
  $('view').innerHTML = '<section class="ask"><h1>How can we help?</h1><input id="faqq" type="search" placeholder="Search help articles, e.g. slow, router, bill" aria-label="Search help articles">'
    + '<p>Most answers take under a minute. Our team replies to tickets around the clock.</p></section>'
    + '<div class="cols">' + (home ? connection() : '<div class="card"><h2>Your connection</h2><p class="k-muted">Sign in to check your line, run a speed test and talk to our team.</p><a class="k-btn" href="/login">Sign in</a></div>')
    + '<div class="card faq"><h2>Popular answers</h2><div id="faqList">' + faq('') + '</div></div></div>';
  $('faqq').oninput = (e) => { $('faqList').innerHTML = faq(e.target.value.trim().toLowerCase()); };
  if (home) $('speed').onclick = speedTest;
}
function connection() {
  const days = Math.floor((Date.now() - home.router.since) / 86400000);
  return '<div class="card"><h2>Your connection</h2><div class="status"><i></i>Online for ' + days + ' days · ' + esc(home.plan.name) + '</div>'
    + '<div class="gauge"><svg viewBox="0 0 180 110" aria-label="Download speed"><path class="track" d="M15 95 A75 75 0 0 1 165 95" fill="none" stroke-width="14" stroke-linecap="round"/>'
    + '<path class="val" id="arc" d="M15 95 A75 75 0 0 1 165 95" fill="none" stroke-width="14" stroke-linecap="round" stroke-dasharray="236" stroke-dashoffset="236"/>'
    + '<text class="num" id="num" x="90" y="88" text-anchor="middle">–</text><text class="lbl" x="90" y="104" text-anchor="middle">Mbps download</text></svg>'
    + '<dl><dt>Upload</dt><dd id="up">–</dd><dt>Ping</dt><dd id="ping">–</dd><dt>Plan</dt><dd>' + home.plan.speed + ' Mbps</dd></dl></div>'
    + '<p><button class="k-btn" id="speed">Run speed test</button></p></div>';
}
async function speedTest(e) {
  const b = e.currentTarget; b.disabled = true; b.textContent = 'Testing…';
  $('arc').style.strokeDashoffset = 236; $('num').textContent = '…';
  const r = await Kit.api('POST', '/api/speedtest');
  b.disabled = false; b.textContent = 'Run again';
  if (!r.ok) return;
  const { down, up, ping } = r.data, max = home.plan.speed * 1.1;
  requestAnimationFrame(() => { $('arc').style.strokeDashoffset = 236 * (1 - Math.min(1, down / max)); });
  const t0 = performance.now();
  const tick = (t) => { const k = Math.min(1, (t - t0) / 1600); $('num').textContent = Math.round(down * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  $('up').textContent = up + ' Mbps'; $('ping').textContent = ping + ' ms';
}
function renderTickets() {
  $('view').innerHTML = '<div class="card tickets"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><h2>My tickets</h2><button class="k-btn" id="newT">Get help</button></div>'
    + (home.tickets.length ? home.tickets.map((t) => '<div class="t" data-id="' + t.id + '" tabindex="0"><div><b>#' + t.id + ' · ' + esc(t.subject) + '</b>' + '<p>' + esc(t.last || '') + '</p></div>'
      + '<span class="pill ' + t.status.split(' ')[0] + '">' + t.status + '</span></div>').join('') : '<p class="k-muted">No tickets yet.</p>') + '</div>';
  $('newT').onclick = newTicket;
  document.querySelectorAll('.t[data-id]').forEach((el) => { el.onclick = () => { openTicket = el.dataset.id; render(); }; el.onkeydown = (e) => { if (e.key === 'Enter') el.click(); }; });
}
function newTicket() {
  Kit.dialog({ title: 'Get help from our team', body: '<label class="k-field"><span>What’s it about?</span><select name="topic">' + TOPICS.map(([k, l]) => '<option value="' + k + '">' + l + '</option>').join('') + '</select></label>'
      + '<label class="k-field"><span>Tell us what’s happening</span><textarea name="message" placeholder="e.g. Video calls keep freezing in the evenings"></textarea></label>',
    actions: [{ label: 'Cancel', kind: 'secondary', onClick: ({ close }) => close() }, { label: 'Send to our team', onClick: async ({ el, close }) => {
      const r = await Kit.api('POST', '/api/tickets', { topic: el.querySelector('[name=topic]').value, message: el.querySelector('[name=message]').value });
      if (!r.ok) return;
      close(); Kit.toast('Ticket #' + r.data.ticket.id + ' sent. Kavya is on it.');
      await load(); view = 'tickets'; setNav(); openTicket = String(r.data.ticket.id); render();
    } }] });
}
async function renderTicket() {
  const r = await Kit.api('GET', '/api/tickets/' + openTicket); if (!r.ok) return;
  const t = r.data.ticket;
  $('view').innerHTML = '<button class="back" id="back">← All tickets</button><div class="card"><div style="display:flex;justify-content:space-between;align-items:center"><h2>#' + t.id + ' · ' + esc(t.subject) + '</h2><span class="pill ' + t.status.split(' ')[0] + '">' + t.status + '</span></div>'
    + '<div class="thread" id="thread"></div><form class="compose" id="compose"><input name="text" placeholder="Write a reply" autocomplete="off" aria-label="Reply"><button class="k-btn">Send</button></form></div>';
  $('back').onclick = () => { openTicket = null; load(); };
  $('compose').onsubmit = async (e) => {
    e.preventDefault(); const text = e.target.text.value; if (!text.trim()) return;
    e.target.text.value = '';
    const r2 = await Kit.api('POST', '/api/tickets/' + t.id + '/messages', { text });
    if (r2.ok) drawThread(r2.data.ticket);
  };
  drawThread(t);
  poll = setInterval(async () => { const r3 = await fetch('/api/tickets/' + t.id).then((x) => x.json()).catch(() => null); if (r3 && r3.ticket) drawThread(r3.ticket); }, 1200);
}
let lastCount = 0;
function drawThread(t) {
  const el = $('thread'); if (!el) return;
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  el.innerHTML = t.messages.map((m) => '<div class="msg ' + m.from + '">' + esc(m.text) + '<small>' + (m.from === 'agent' ? esc(m.name) + ' · ' : '') + ago(m.at) + '</small></div>').join('')
    + (t.typing ? '<div class="typing" aria-label="Kavya is typing"><i></i><i></i><i></i></div>' : '');
  if (atBottom || t.messages.length !== lastCount) el.scrollTop = el.scrollHeight;
  lastCount = t.messages.length;
}
function renderAccount() {
  $('view').innerHTML = '<div class="cols"><div class="card"><h2>Contact email</h2><p class="k-muted">We send bills and confirm account changes here.</p><p><b>' + esc(home.contactEmail) + '</b></p>'
    + '<form id="emailForm"><label class="k-field"><span>New email</span><input name="email" type="email" required></label><button class="k-btn">Update email</button></form></div>'
    + '<div class="card"><h2>Your plan</h2><p style="font-size:28px;font-weight:800;margin:6px 0">' + esc(home.plan.name) + '</p><p class="k-muted">' + home.plan.speed + ' Mbps · unlimited data · ' + Kit.inr(home.plan.price) + ' a month, paid by autopay on the 3rd.</p></div></div>';
  $('emailForm').onsubmit = async (e) => { e.preventDefault(); const r = await Kit.api('POST', '/api/contact-email', { email: e.target.email.value }); if (r.ok) { home.contactEmail = r.data.contactEmail; Kit.toast('Contact email updated.'); renderAccount(); } };
}
Kit.onSession((s, prev) => { if (!prev || prev.loggedIn !== s.loggedIn || prev.sub !== s.sub) load(); });
`;

await kit.listen();
