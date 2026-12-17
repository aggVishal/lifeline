// Kestrel Bank: a fictional retail bank.
// Customers signed in through the backup sign-in can use everything, like a normal sign-in.
import crypto from 'node:crypto';
import { createDemoApp, inr } from '../lib/demo-app-kit.js';

const DAY = 86400000;
const accounts = new Map();

// Deterministic, realistic-looking history per customer.
function seedFor(sub) {
  let h = crypto.createHash('sha256').update(String(sub)).digest().readUInt32BE(0);
  return () => { h = (h * 1664525 + 1013904223) >>> 0; return h / 2 ** 32; };
}
function acct(sub) {
  if (accounts.has(sub)) return accounts.get(sub);
  const rnd = seedFor(sub);
  const merchants = [
    ['Fresh Basket groceries', 'groceries', 300, 2400], ['Metro fuel station', 'transport', 500, 2500], ['City Power electricity', 'bills', 1200, 2600],
    ['Chai Point café', 'food', 120, 480], ['Movie Mantra', 'fun', 350, 900], ['Rapid Rides', 'transport', 90, 420], ['Pharma Plus', 'health', 150, 1400],
  ];
  const tx = [];
  const now = Date.now();
  tx.push({ id: 'salary', at: now - 27 * DAY, text: 'Salary · Acme Technologies', cat: 'income', amount: 145000 });
  tx.push({ id: 'rent', at: now - 25 * DAY, text: 'Rent · Sharma Properties', cat: 'home', amount: -32000 });
  for (let d = 26; d >= 0; d -= 1) {
    const n = rnd() < 0.35 ? 0 : 1 + Math.floor(rnd() * 2);
    for (let i = 0; i < n; i += 1) {
      const m = merchants[Math.floor(rnd() * merchants.length)];
      tx.push({ id: `t${d}${i}`, at: now - d * DAY - Math.floor(rnd() * 8) * 3600000, text: m[0], cat: m[1], amount: -Math.round(m[2] + rnd() * (m[3] - m[2])) });
    }
  }
  tx.sort((a, b) => b.at - a.at);
  const a = {
    balance: 124500 + Math.round(rnd() * 40000),
    number: String(4000 + Math.floor(rnd() * 5999)),
    payees: [
      { id: 'p1', name: 'Sharma Properties', detail: 'Rent · account ••2291' },
      { id: 'p2', name: 'Ananya Rao', detail: 'Friend · UPI ananya@okbank' },
      { id: 'p3', name: 'City Power', detail: 'Electricity · biller ID 88213' },
    ],
    tx,
  };
  accounts.set(sub, a);
  return a;
}
function spend30(a) {
  const days = Array.from({ length: 30 }, () => 0);
  const start = new Date(); start.setHours(0, 0, 0, 0);
  for (const t of a.tx) {
    if (t.amount >= 0 || t.cat === 'home') continue; // everyday spending: leave out rent
    const d = Math.floor((start.getTime() + DAY - t.at) / DAY);
    if (d >= 0 && d < 30) days[29 - d] += -t.amount;
  }
  return days;
}

const kit = createDemoApp('bank', {
  page,
});

kit.get('/api/overview', ({ s }) => {
  const a = acct(s.sub);
  return { balance: a.balance, number: a.number, payees: a.payees, tx: a.tx.slice(0, 60), spend: spend30(a) };
});

kit.post('/api/transfer', ({ s, body }) => {
  const a = acct(s.sub);
  const payee = a.payees.find((p) => p.id === body.payeeId);
  const amount = Math.round(Number(body.amount));
  if (!payee) return { error: 'Choose who to pay.' };
  if (!amount || amount < 1) return { error: 'Enter an amount of at least ₹1.' };
  if (amount > a.balance) return { error: `That’s more than your balance of ${inr(a.balance)}.` };
  a.balance -= amount;
  const t = { id: crypto.randomUUID(), at: Date.now(), text: `To ${payee.name}${body.note ? ` · ${String(body.note).slice(0, 40)}` : ''}`, cat: 'transfer', amount: -amount };
  a.tx.unshift(t);
  kit.report('transfer', { email: s.email, amount, via: s.idp });
  return { ref: `KB${crypto.randomInt(10000000, 99999999)}`, balance: a.balance, tx: t };
});

kit.post('/api/payee', ({ s, body }) => {
  const name = String(body.name || '').trim().slice(0, 50);
  const acc = String(body.account || '').replace(/\D/g, '');
  if (!name || acc.length < 6) return { error: 'Enter a name and an account number.' };
  const p = { id: crypto.randomUUID(), name, detail: `Account ••${acc.slice(-4)}` };
  acct(s.sub).payees.push(p);
  kit.report('payee_added', { email: s.email });
  return { payee: p };
});

kit.post('/api/statement', ({ s }) => { kit.report('statement', { email: s.email, via: s.idp }); return { ok: true }; });

function page() {
  return {
    title: 'Kestrel Bank · online banking',
    favicon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%2313294B'/%3E%3Cpath d='M5 19c5-1 9-5 11-11 1 5 4 8 11 9-5 1-8 3-10 7-2-3-6-5-12-5z' fill='%23E8F0FB'/%3E%3C/svg%3E",
    css: CSS, body: BODY, js: JS,
  };
}

const CSS = `
:root{--brand:#13294B;--brand-ink:#fff;--sky:#E8F0FB;--ink:#14213A;--muted:#5B6678;--line:#DDE3EC;--surface:#fff;--page:#F3F6FA;
  --in:#0F8A6A;--out:#B3261E;--radius:8px;--serif:"Iowan Old Style","Charter","Georgia",serif;--font:"Helvetica Neue",system-ui,-apple-system,sans-serif}
.bar{background:var(--brand);color:#fff}
.bar-in{max-width:1120px;margin:0 auto;padding:14px 24px;display:flex;align-items:center;gap:28px}
.mark{display:flex;align-items:center;gap:10px;font-family:var(--serif);font-size:22px;text-decoration:none;color:#fff}
.mark svg{width:30px;height:30px}
.bar nav{display:flex;gap:20px;flex:1}.bar nav button{background:none;border:0;color:#B9C6DB;font:500 15px var(--font);cursor:pointer;padding:6px 0;border-bottom:2px solid transparent}
.bar nav button[aria-selected=true]{color:#fff;border-color:#fff}
.bar .k-chip{border-color:rgba(255,255,255,.25)}.bar .k-chip-state.ok{color:#8FE3C5}.bar .k-chip-state.warn{color:#FFD27A}
.bar .k-avatar{background:#E8F0FB;color:var(--brand)}.bar .k-btn{background:#fff;color:var(--brand)}
main{max-width:1120px;margin:0 auto;padding:26px 24px 48px}
[data-kit=banner]:not(:empty){margin-bottom:18px}
.hello{font-family:var(--serif);font-size:28px;margin:0 0 18px;font-weight:400}
.top{display:grid;grid-template-columns:1.1fr 1fr;gap:20px;margin-bottom:20px}
.box{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:22px 24px}
.acct-name{display:flex;justify-content:space-between;color:var(--muted);font-size:14px}
.balance{display:flex;align-items:baseline;gap:12px;margin:8px 0 4px}
.balance .amt{font-family:var(--serif);font-size:48px;letter-spacing:-.01em;font-variant-numeric:lining-nums tabular-nums}
.eye{background:none;border:1px solid var(--line);border-radius:999px;padding:4px 10px;font:13px var(--font);color:var(--muted);cursor:pointer}
.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}
.chart h3,.tx h3{margin:0;font-size:15px;font-weight:600}.chart .sub{color:var(--muted);font-size:13px;margin-bottom:6px}
.chart svg{width:100%;height:150px;display:block}.chart rect{fill:#C9D6EA;transition:fill .1s}.chart rect.hot,.chart rect:hover{fill:var(--brand)}
.chart .tip{font-size:13px;color:var(--ink);min-height:20px}
.tx-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;flex-wrap:wrap}
.filters{display:flex;gap:6px}.filters button{border:1px solid var(--line);background:var(--surface);border-radius:999px;padding:5px 12px;font:500 13px var(--font);cursor:pointer;color:var(--ink)}
.filters button[aria-pressed=true]{background:var(--brand);border-color:var(--brand);color:#fff}
.tx input{padding:7px 12px;border:1px solid var(--line);border-radius:999px;font:14px var(--font);width:200px}
.row{display:grid;grid-template-columns:36px 1fr auto;gap:12px;align-items:center;padding:11px 4px;border-top:1px solid var(--line)}
.row .c{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:var(--sky);font-size:16px}
.row .d{font-size:13px;color:var(--muted)}.row .a{font-variant-numeric:tabular-nums;font-weight:600}
.row .a.in{color:var(--in)}.row.new{animation:hl 2.4s ease-out}@keyframes hl{from{background:#FFF6D6}}
.hero{display:grid;grid-template-columns:1.2fr 1fr;gap:40px;align-items:center;padding:30px 0}
.hero h1{font-family:var(--serif);font-weight:400;font-size:46px;line-height:1.08;margin:0 0 14px;letter-spacing:-.01em}
.hero p{color:var(--muted);font-size:17px;max-width:46ch}
.signin{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:26px}
.signin h2{font-family:var(--serif);font-weight:400;margin:0 0 6px}
.payee-list{display:grid;gap:8px;margin:6px 0 4px}
.payee{display:flex;align-items:center;gap:12px;border:1px solid var(--line);border-radius:8px;padding:10px 12px;cursor:pointer}
.payee input{accent-color:var(--brand)}.payee b{display:block;font-weight:600}.payee span{font-size:13px;color:var(--muted)}
.payee:has(input:checked){border-color:var(--brand);background:var(--sky)}
.chips{display:flex;gap:6px;margin-top:6px}.chips button{border:1px solid var(--line);background:var(--surface);border-radius:999px;padding:4px 10px;font:13px var(--font);cursor:pointer}
.review{background:var(--sky);border-radius:8px;padding:16px;margin:4px 0}
.review .big{font-family:var(--serif);font-size:34px}.review dl{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:10px 0 0;font-size:14px}.review dt{color:var(--muted)}.review dd{margin:0}
footer.demo{max-width:1120px;margin:0 auto;padding:0 24px 30px}
@media(max-width:820px){.top,.hero{grid-template-columns:1fr}.bar nav{display:none}.balance .amt{font-size:38px}}
`;

const BODY = `
<div class="bar"><div class="bar-in">
  <a class="mark" href="/"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 19c6-1 10-5 13-12 1 6 5 9 13 10-6 1-9 4-12 8-2-4-7-6-14-6z" fill="#E8F0FB"/></svg>Kestrel Bank</a>
  <nav id="nav"><button data-v="home" aria-selected="true">Accounts</button><button data-v="pay" aria-selected="false">Payments</button></nav>
  <div data-kit="account"></div>
</div></div>
<main>
  <div data-kit="banner"></div>
  <div id="view"></div>
</main>
<footer class="demo" data-kit="demo-nav"></footer>
`;

const JS = `
const $ = (id) => document.getElementById(id);
const { esc, inr } = Kit;
const ICON = { groceries: '🛒', transport: '🚕', bills: '💡', food: '☕', fun: '🎬', health: '💊', income: '💼', home: '🏠', transfer: '↗' };
let data = null, hidden = false, filter = 'all', search = '', view = 'home';

function greet(name) { const h = new Date().getHours(); return (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening') + ', ' + esc(String(name || '').split(' ')[0]); }
const when = (t) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

async function load() {
  const s = Kit.session;
  if (!s || !s.loggedIn) { data = null; renderOut(); return; }
  const r = await Kit.api('GET', '/api/overview'); if (!r.ok) return;
  data = r.data; render();
}
function renderOut() {
  $('view').innerHTML = '<section class="hero"><div><h1>Your money, without the branch queue</h1>'
    + '<p>Check your balance, pay rent and download statements from anywhere. Payments are protected by your sign-in and never leave without your confirmation.</p></div>'
    + '<div class="signin"><h2>Sign in to online banking</h2><p class="k-muted">Use the same sign-in as the rest of your accounts.</p><a class="k-btn block" href="/login">Sign in</a></div></section>';
}
function render() {
  if (!data) return;
  if (view === 'pay') return renderPay();
  const s = Kit.session;
  $('view').innerHTML = '<h1 class="hello">' + greet(s.name || s.email) + '</h1><div class="top">'
    + '<div class="box"><div class="acct-name"><span>Savings account ••' + data.number + '</span><span>Available</span></div>'
    + '<div class="balance"><span class="amt" id="bal">' + (hidden ? '₹ ••••••' : inr(data.balance)) + '</span><button class="eye" id="eye">' + (hidden ? 'Show' : 'Hide') + '</button></div>'
    + '<div class="k-muted" style="font-size:14px">Interest 3.5% a year, paid quarterly</div>'
    + '<div class="actions"><button class="k-btn" id="send">Send money</button><button class="k-btn secondary" id="addPayee">Add payee</button><button class="k-btn secondary" id="stmt">Download statement</button></div></div>'
    + '<div class="box chart"><h3>Everyday spending, last 30 days</h3><div class="sub">' + inr(data.spend.reduce((a, b) => a + b, 0)) + ' spent, not counting rent</div>' + chart(data.spend) + '<div class="tip" id="tip">Hover a bar to see that day</div></div></div>'
    + '<div class="box tx"><div class="tx-head"><h3>Transactions</h3><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><div class="filters" id="filters">'
    + [['all', 'All'], ['in', 'Money in'], ['out', 'Money out']].map(([k, l]) => '<button data-f="' + k + '" aria-pressed="' + (filter === k) + '">' + l + '</button>').join('')
    + '</div><input id="search" type="search" placeholder="Search transactions" value="' + esc(search) + '"></div></div><div id="rows"></div></div>';
  renderRows();
  $('eye').onclick = () => { hidden = !hidden; render(); };
  $('send').onclick = () => sendMoney();
  $('addPayee').onclick = addPayee;
  $('stmt').onclick = statement;
  $('filters').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { filter = b.dataset.f; render(); } };
  $('search').oninput = (e) => { search = e.target.value.toLowerCase(); renderRows(); };
  document.querySelectorAll('.chart rect').forEach((r) => r.addEventListener('mouseenter', () => {
    const d = new Date(Date.now() - (29 - r.dataset.i) * 86400000);
    $('tip').textContent = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) + ': ' + inr(data.spend[r.dataset.i]) + ' spent';
  }));
}
function chart(days) {
  const max = Math.max(...days, 1), w = 300 / days.length;
  return '<svg viewBox="0 0 300 120" preserveAspectRatio="none" role="img" aria-label="Daily spending">' + days.map((v, i) => {
    const h = Math.max(2, (v / max) * 112);
    return '<rect data-i="' + i + '" x="' + (i * w + 1) + '" y="' + (118 - h) + '" width="' + (w - 2) + '" height="' + h + '" rx="1.5"' + (i === 29 ? ' class="hot"' : '') + '><title>' + inr(v) + '</title></rect>';
  }).join('') + '</svg>';
}
function renderRows(highlight) {
  const list = data.tx.filter((t) => (filter === 'all' || (filter === 'in' ? t.amount > 0 : t.amount < 0)) && (!search || t.text.toLowerCase().includes(search)));
  $('rows').innerHTML = list.length ? list.slice(0, 25).map((t) => '<div class="row' + (t.id === highlight ? ' new' : '') + '"><span class="c" aria-hidden="true">' + (ICON[t.cat] || '•') + '</span>'
    + '<div><div>' + esc(t.text) + '</div><div class="d">' + when(t.at) + '</div></div>'
    + '<div class="a ' + (t.amount > 0 ? 'in' : '') + '">' + (t.amount > 0 ? '+' : '−') + inr(Math.abs(t.amount)) + '</div></div>').join('')
    : '<p class="k-muted">No transactions match.</p>';
}
function renderPay() {
  $('view').innerHTML = '<h1 class="hello">Payments</h1><div class="box"><div class="tx-head"><h3>Your payees</h3><button class="k-btn small" id="addPayee">Add payee</button></div>'
    + data.payees.map((p) => '<div class="row"><span class="c" aria-hidden="true">' + esc(p.name[0]) + '</span><div><div>' + esc(p.name) + '</div><div class="d">' + esc(p.detail) + '</div></div>'
    + '<button class="k-btn small secondary" data-pay="' + p.id + '">Pay</button></div>').join('') + '</div>';
  $('addPayee').onclick = addPayee;
  document.querySelectorAll('[data-pay]').forEach((b) => b.onclick = () => sendMoney(b.dataset.pay));
}

// Count the balance from the old to the new value so the change is visible.
function animateBalance(from, to) {
  const el = $('bal'); if (!el || hidden) return;
  const t0 = performance.now();
  const step = (t) => { const k = Math.min(1, (t - t0) / 700); el.textContent = inr(Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

function sendMoney(preselect) {
  const first = preselect || data.payees[0]?.id;
  Kit.dialog({
    title: 'Send money', wide: true,
    body: '<div id="step1"><div class="payee-list">' + data.payees.map((p) => '<label class="payee"><input type="radio" name="payee" value="' + p.id + '"' + (p.id === first ? ' checked' : '') + '><span><b>' + esc(p.name) + '</b><span>' + esc(p.detail) + '</span></span></label>').join('') + '</div>'
      + '<label class="k-field"><span>Amount</span><input name="amount" inputmode="numeric" placeholder="₹0" value="5000"></label>'
      + '<div class="chips">' + [500, 2000, 5000, 15000].map((v) => '<button type="button" data-amt="' + v + '">' + inr(v) + '</button>').join('') + '</div>'
      + '<label class="k-field"><span>Note for the payee (optional)</span><input name="note" maxlength="40" placeholder="e.g. December rent"></label></div><div id="step2" hidden></div>',
    actions: [{ label: 'Cancel', kind: 'secondary', onClick: ({ close }) => close() },
      { label: 'Review payment', onClick: ({ el, close, button }) => {
        const s2 = el.querySelector('#step2');
        if (!s2.hidden) return confirm(el, close, button);
        const payeeId = el.querySelector('input[name=payee]:checked')?.value;
        const amount = Number(String(el.querySelector('[name=amount]').value).replace(/[^\\d.]/g, ''));
        if (!payeeId || !amount) return Kit.toast('Choose a payee and enter an amount.', 'bad');
        const p = data.payees.find((x) => x.id === payeeId);
        el.querySelector('#step1').hidden = true; s2.hidden = false;
        s2.dataset.payee = payeeId; s2.dataset.amount = amount; s2.dataset.note = el.querySelector('[name=note]').value;
        s2.innerHTML = '<div class="review"><div class="k-muted">You’re sending</div><div class="big">' + inr(amount) + '</div><dl><dt>To</dt><dd>' + esc(p.name) + ' · ' + esc(p.detail) + '</dd><dt>From</dt><dd>Savings ••' + data.number + '</dd><dt>Arrives</dt><dd>Instantly (IMPS)</dd></dl></div><p class="k-muted" style="font-size:13px">Check the details. Payments can’t be cancelled once sent.</p>';
        button.textContent = 'Confirm and send';
      } }],
    onOpen: ({ el }) => el.querySelectorAll('[data-amt]').forEach((b) => b.onclick = () => { el.querySelector('[name=amount]').value = b.dataset.amt; }),
  });
}
async function confirm(el, close, button) {
  const s2 = el.querySelector('#step2');
  button.disabled = true; button.textContent = 'Sending…';
  const before = data.balance;
  const r = await Kit.api('POST', '/api/transfer', { payeeId: s2.dataset.payee, amount: Number(s2.dataset.amount), note: s2.dataset.note });
  close();
  if (!r.ok) return;
  data.balance = r.data.balance; data.tx.unshift(r.data.tx);
  view = 'home'; setNav(); render(); renderRows(r.data.tx.id); animateBalance(before, data.balance);
  Kit.toast('Sent ' + inr(-r.data.tx.amount) + '. Reference ' + r.data.ref + '.');
}
function addPayee() {
  Kit.dialog({ title: 'Add a payee', body: '<label class="k-field"><span>Name</span><input name="name" placeholder="Ravi Kumar"></label><label class="k-field"><span>Account number</span><input name="account" inputmode="numeric" placeholder="0000 0000 0000"></label>',
    actions: [{ label: 'Cancel', kind: 'secondary', onClick: ({ close }) => close() }, { label: 'Add payee', onClick: async ({ el, close }) => {
      const r = await Kit.api('POST', '/api/payee', { name: el.querySelector('[name=name]').value, account: el.querySelector('[name=account]').value });
      if (r.blocked) return close();
      if (!r.ok) return;
      close(); data.payees.push(r.data.payee); Kit.toast(r.data.payee.name + ' added as a payee.'); render();
    } }] });
}
async function statement() {
  const r = await Kit.api('POST', '/api/statement'); if (!r.ok) return;
  const csv = 'Date,Description,Amount (INR)\\n' + data.tx.map((t) => new Date(t.at).toISOString().slice(0, 10) + ',"' + t.text.replace(/"/g, '""') + '",' + t.amount).join('\\n');
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'kestrel-statement-' + data.number + '.csv' });
  a.click(); Kit.toast('Statement downloaded.');
}
function setNav() { document.querySelectorAll('#nav [data-v]').forEach((b) => b.setAttribute('aria-selected', b.dataset.v === view)); }
$('nav').onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; view = b.dataset.v; setNav(); data ? render() : renderOut(); };
Kit.onSession((s, prev) => { if (!prev || prev.loggedIn !== s.loggedIn || prev.sub !== s.sub) load(); });
`;

await kit.listen();
