// Saffron Market: a fictional grocery and home-delivery shop.
// Customers signed in through the backup sign-in can use everything, like a normal sign-in.
import crypto from 'node:crypto';
import { createDemoApp, inr } from '../lib/demo-app-kit.js';
const PRODUCTS = [
  { id: 'mango', name: 'Alphonso mangoes', unit: '1 kg', price: 449, cat: 'fresh', icon: '🥭', tint: '#FFE8B3' },
  { id: 'banana', name: 'Robusta bananas', unit: '12 pcs', price: 69, cat: 'fresh', icon: '🍌', tint: '#FFF4BF' },
  { id: 'tomato', name: 'Hybrid tomatoes', unit: '1 kg', price: 42, cat: 'fresh', icon: '🍅', tint: '#FFD9D2' },
  { id: 'spinach', name: 'Spinach bunch', unit: '250 g', price: 35, cat: 'fresh', icon: '🥬', tint: '#DDF2D8' },
  { id: 'rice', name: 'Aged basmati rice', unit: '5 kg', price: 699, cat: 'staples', icon: '🍚', tint: '#F1ECE0' },
  { id: 'dal', name: 'Toor dal', unit: '1 kg', price: 169, cat: 'staples', icon: '🫘', tint: '#F5E3C8' },
  { id: 'oil', name: 'Cold-pressed groundnut oil', unit: '1 L', price: 289, cat: 'staples', icon: '🫙', tint: '#FBEFC9' },
  { id: 'paneer', name: 'Fresh paneer', unit: '200 g', price: 95, cat: 'dairy', icon: '🧀', tint: '#FFF6DA' },
  { id: 'curd', name: 'Set curd', unit: '400 g', price: 45, cat: 'dairy', icon: '🥛', tint: '#EEF3F8' },
  { id: 'coffee', name: 'Filter coffee powder', unit: '500 g', price: 649, cat: 'home', icon: '☕', tint: '#EADBCF' },
  { id: 'airfryer', name: 'Air fryer, 4.2 L', unit: '1 pc', price: 6499, cat: 'home', icon: '🍳', tint: '#E3E6EA' },
  { id: 'cookware', name: 'Tri-ply cookware set', unit: '5 pcs', price: 8999, cat: 'home', icon: '🍲', tint: '#E8E2F2' },
];
const byId = Object.fromEntries(PRODUCTS.map((p) => [p.id, p]));
const orders = new Map();   // sub -> [order]
const refundTo = new Map(); // sub -> masked UPI ID

const kit = createDemoApp('store', {
  page,
});

kit.app.get('/api/catalog', (req, res) => res.json({ products: PRODUCTS }));

kit.post('/api/order', ({ s, body }) => {
  const items = (Array.isArray(body.items) ? body.items : [])
    .map((i) => ({ p: byId[i.id], qty: Math.max(0, Math.min(20, Math.floor(+i.qty || 0))) }))
    .filter((i) => i.p && i.qty);
  if (!items.length) return { error: 'Your basket is empty.' };
  const subtotal = items.reduce((t, i) => t + i.p.price * i.qty, 0);
  const delivery = subtotal >= 199 ? 0 : 25;
  const total = subtotal + delivery;
  const order = {
    id: `SM-${crypto.randomInt(100000, 999999)}`, at: Date.now(), total, delivery,
    items: items.map((i) => ({ name: i.p.name, qty: i.qty, price: i.p.price, icon: i.p.icon })),
    etaMin: 12 + crypto.randomInt(0, 6),
  };
  orders.set(s.sub, [order, ...(orders.get(s.sub) || [])]);
  kit.report('order', { email: s.email, total, via: s.idp });
  return { order };
});

kit.get('/api/orders', ({ s }) => ({ orders: orders.get(s.sub) || [] }));
kit.get('/api/account', ({ s }) => ({ refundTo: refundTo.get(s.sub) || null }));
kit.post('/api/refund-account', ({ s, body }) => {
  const upi = String(body.upi || '').trim();
  if (!/^[\w.-]{2,}@[a-z]{2,}$/i.test(upi)) return { error: 'Enter a UPI ID like name@bank.' };
  refundTo.set(s.sub, upi.replace(/^(.{2}).*(@.*)$/, '$1•••$2'));
  kit.report('refund_account_changed', { email: s.email });
  return { refundTo: refundTo.get(s.sub) };
});

function page() {
  return {
    title: 'Saffron Market · groceries in minutes',
    favicon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='15' fill='%231F6B45'/%3E%3Cpath d='M16 6c3 4 3 8 0 10-3-2-3-6 0-10zM26 16c-4 3-8 3-10 0 2-3 6-3 10 0zM16 26c-3-4-3-8 0-10 3 2 3 6 0 10zM6 16c4-3 8-3 10 0-2 3-6 3-10 0z' fill='%23F2A900'/%3E%3C/svg%3E",
    css: CSS,
    body: BODY,
    js: JS,
  };
}

const CSS = `
:root{--brand:#1F6B45;--brand-ink:#fff;--marigold:#F2A900;--mint:#EEF5EF;--ink:#1C1F1A;--muted:#5D665F;--line:#DCE5DD;--surface:#fff;--page:#F7FAF7;
  --radius:12px;--font:"Avenir Next","Avenir","Nunito Sans",system-ui,sans-serif}
.top{position:sticky;top:0;z-index:20;background:var(--surface);border-bottom:1px solid var(--line)}
.top-in{max-width:1180px;margin:0 auto;padding:12px 20px;display:flex;align-items:center;gap:20px}
.logo{display:flex;align-items:center;gap:10px;text-decoration:none;font-weight:800;font-size:20px;letter-spacing:-.01em;color:var(--brand)}
.logo svg{width:34px;height:34px}
.deliver{display:flex;flex-direction:column;line-height:1.2;font-size:13px;padding-left:18px;border-left:1px solid var(--line)}
.deliver b{font-size:15px}.deliver span{color:var(--muted)}
.search{flex:1;position:relative}.search input{width:100%;padding:11px 14px 11px 40px;border-radius:999px;border:1px solid var(--line);background:var(--mint);font:15px var(--font)}
.search svg{position:absolute;left:14px;top:50%;transform:translateY(-50%);width:16px;color:var(--muted)}
.cart-btn{position:relative;display:flex;align-items:center;gap:8px;background:var(--brand);color:#fff;border:0;border-radius:999px;padding:10px 18px;font:700 15px var(--font);cursor:pointer}
.cart-btn .count{background:var(--marigold);color:var(--ink);border-radius:999px;min-width:22px;height:22px;display:grid;place-items:center;font-size:12px;padding:0 6px}
.cart-btn.bump{animation:bump .3s}@keyframes bump{40%{transform:scale(1.08)}}
.tabs{max-width:1180px;margin:0 auto;padding:0 20px;display:flex;gap:24px}
.tabs button{background:none;border:0;border-bottom:3px solid transparent;padding:10px 0;font:600 15px var(--font);color:var(--muted);cursor:pointer}
.tabs button[aria-selected=true]{color:var(--ink);border-color:var(--marigold)}
main{max-width:1180px;margin:0 auto;padding:18px 20px 48px}
[data-kit=banner]:not(:empty){margin-bottom:16px}
.promo{display:flex;align-items:center;justify-content:space-between;gap:24px;background:var(--brand);color:#fff;border-radius:18px;padding:26px 30px;margin-bottom:22px;overflow:hidden;position:relative}
.promo h1{margin:0;font-size:30px;line-height:1.15;letter-spacing:-.015em;max-width:20ch}
.promo p{margin:8px 0 0;opacity:.85}
.promo .clock{font-weight:800;font-size:64px;line-height:1;color:var(--marigold);font-variant-numeric:tabular-nums;white-space:nowrap}
.promo .clock small{display:block;font-size:14px;font-weight:600;color:#fff;opacity:.8;text-align:right}
.cats{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
.cats button{border:1px solid var(--line);background:var(--surface);border-radius:999px;padding:8px 16px;font:600 14px var(--font);cursor:pointer;color:var(--ink)}
.cats button[aria-pressed=true]{background:var(--ink);color:#fff;border-color:var(--ink)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:14px}
.p{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:12px;display:flex;flex-direction:column}
.p .pic{aspect-ratio:4/3;border-radius:9px;display:grid;place-items:center;font-size:58px;margin-bottom:10px}
.p .name{font-weight:600;line-height:1.3}.p .unit{color:var(--muted);font-size:13px}
.p .row{display:flex;align-items:center;justify-content:space-between;margin-top:auto;padding-top:10px}
.p .price{font-weight:800;font-size:17px}
.add{border:1.5px solid var(--brand);color:var(--brand);background:var(--surface);border-radius:8px;padding:6px 18px;font:700 14px var(--font);cursor:pointer}
.step{display:flex;align-items:center;background:var(--brand);color:#fff;border-radius:8px;overflow:hidden}
.step button{background:none;border:0;color:#fff;width:32px;height:32px;font:700 18px var(--font);cursor:pointer}
.step span{min-width:22px;text-align:center;font-weight:700}
.empty{padding:50px 20px;text-align:center;color:var(--muted)}
/* Drawer */
.scrim{position:fixed;inset:0;background:rgba(20,30,22,.35);opacity:0;pointer-events:none;transition:opacity .2s;z-index:40}
.drawer{position:fixed;top:0;right:0;height:100%;width:min(420px,100vw);background:var(--surface);z-index:41;transform:translateX(100%);visibility:hidden;transition:transform .25s ease-out,visibility 0s .25s;display:flex;flex-direction:column;box-shadow:-12px 0 40px rgba(0,0,0,.15)}
body.cart-open .scrim{opacity:1;pointer-events:auto}body.cart-open .drawer{transform:none;visibility:visible;transition:transform .25s ease-out}
.drawer header{display:flex;align-items:center;justify-content:space-between;padding:18px 20px;border-bottom:1px solid var(--line)}
.drawer h2{margin:0;font-size:20px}
.eta{display:flex;align-items:center;gap:12px;margin:14px 20px 0;background:var(--mint);border-radius:12px;padding:12px 14px}
.eta b{font-size:22px;color:var(--brand);white-space:nowrap}.eta span{font-size:13px;color:var(--muted)}
.lines{flex:1;overflow:auto;padding:6px 20px}
.line{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--line)}
.line .ico{width:46px;height:46px;border-radius:9px;display:grid;place-items:center;font-size:26px}
.line .t{flex:1;font-size:14px}.line .t small{display:block;color:var(--muted)}
.sum{padding:16px 20px;border-top:1px solid var(--line)}
.sum div{display:flex;justify-content:space-between;font-size:14px;margin:4px 0}.sum .tot{font-size:18px;font-weight:800;margin-top:8px}
.note{font-size:13px;background:var(--warnbg);color:var(--warn);border-radius:10px;padding:10px 12px;margin:10px 0 0}
.sum .k-btn{margin-top:12px;padding:14px}
/* Orders */
.order{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:16px 18px;margin-bottom:12px;display:grid;grid-template-columns:1fr auto;gap:6px 20px}
.order h3{margin:0;font-size:16px}.order .icons{font-size:22px;letter-spacing:4px}.order .meta{color:var(--muted);font-size:13px}
.order .amt{font-weight:800;font-size:18px;text-align:right}
.tag{display:inline-block;font-size:12px;font-weight:700;border-radius:999px;padding:2px 9px;background:var(--mint);color:var(--brand)}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:20px;max-width:560px}
.panel h2{margin:0 0 4px;font-size:20px}
.done{text-align:center;padding:6px 0 4px}.done svg{width:74px;height:74px}
.done circle{stroke:var(--brand);stroke-width:4;fill:none;stroke-dasharray:220;stroke-dashoffset:220;animation:draw .5s ease-out forwards}
.done path{stroke:var(--brand);stroke-width:5;fill:none;stroke-linecap:round;stroke-dasharray:60;stroke-dashoffset:60;animation:draw .35s .4s ease-out forwards}
@keyframes draw{to{stroke-dashoffset:0}}
footer.demo{max-width:1180px;margin:0 auto;padding:0 20px 30px}
@media(max-width:760px){.deliver,.search{display:none}.promo{flex-direction:column;align-items:flex-start}.promo .clock{font-size:44px}}
`;

const BODY = `
<div class="top"><div class="top-in">
  <a class="logo" href="/" aria-label="Saffron Market home"><svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="#1F6B45"/><path d="M16 6c3 4 3 8 0 10-3-2-3-6 0-10zM26 16c-4 3-8 3-10 0 2-3 6-3 10 0zM16 26c-3-4-3-8 0-10 3 2 3 6 0 10zM6 16c4-3 8-3 10 0-2 3-6 3-10 0z" fill="#F2A900"/></svg>Saffron Market</a>
  <div class="deliver"><b>Delivery in 14 min</b><span>Home · Indiranagar, Bengaluru</span></div>
  <label class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="q" type="search" placeholder="Search for mangoes, rice, paneer…" aria-label="Search products"></label>
  <div data-kit="account"></div>
  <button class="cart-btn" id="cartBtn" aria-label="Open basket">Basket <span class="count" id="count">0</span></button>
</div>
<nav class="tabs" role="tablist">
  <button role="tab" data-view="shop" aria-selected="true">Shop</button>
  <button role="tab" data-view="orders" aria-selected="false">Your orders</button>
  <button role="tab" data-view="account" aria-selected="false">Account</button>
</nav></div>
<main>
  <div data-kit="banner"></div>
  <section id="v-shop">
    <div class="promo"><div><h1>Fresh groceries at your door before the kettle boils</h1><p>Free delivery on baskets over ₹199. Pay on delivery or UPI.</p></div>
      <div class="clock" id="clock">14:00<small>estimated delivery time</small></div></div>
    <div class="cats" id="cats"></div>
    <div class="grid" id="grid"></div>
  </section>
  <section id="v-orders" hidden></section>
  <section id="v-account" hidden></section>
</main>
<div class="scrim" id="scrim"></div>
<aside class="drawer" id="drawer" aria-label="Your basket">
  <header><h2>Your basket</h2><button class="k-x" id="closeCart" aria-label="Close basket">×</button></header>
  <div class="eta"><b id="etaMin">14 min</b><span>Packed by a store 1.2 km away and delivered on a scooter</span></div>
  <div class="lines" id="lines"></div>
  <div class="sum" id="sum"></div>
</aside>
<footer class="demo" data-kit="demo-nav"></footer>
`;

const JS = `
const CATS = [['all','All'],['fresh','Fruits & vegetables'],['staples','Rice, dal & oil'],['dairy','Dairy'],['home','Kitchen & home']];
let PRODUCTS = [], cat = 'all', q = '';
let cart = {};
try { cart = JSON.parse(localStorage.getItem('sm_cart') || '{}'); } catch {}
const save = () => { try { localStorage.setItem('sm_cart', JSON.stringify(cart)); } catch {} };
const $ = (id) => document.getElementById(id);
const { esc, inr } = Kit;

async function boot() {
  const r = await (await fetch('/api/catalog')).json();
  PRODUCTS = r.products;
  $('cats').innerHTML = CATS.map(([k, l]) => '<button data-c="' + k + '" aria-pressed="' + (k === cat) + '">' + l + '</button>').join('');
  $('cats').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; cat = b.dataset.c; $('cats').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b)); renderGrid(); };
  $('q').oninput = (e) => { q = e.target.value.trim().toLowerCase(); renderGrid(); };
  renderGrid(); renderCart();
}

function stepper(id) {
  const n = cart[id] || 0;
  return n ? '<div class="step"><button data-dec="' + id + '" aria-label="Remove one">−</button><span>' + n + '</span><button data-inc="' + id + '" aria-label="Add one">+</button></div>'
           : '<button class="add" data-inc="' + id + '">Add</button>';
}
function renderGrid() {
  const list = PRODUCTS.filter((p) => (cat === 'all' || p.cat === cat) && (!q || p.name.toLowerCase().includes(q)));
  $('grid').innerHTML = list.length ? list.map((p) => '<article class="p"><div class="pic" style="background:' + p.tint + '" aria-hidden="true">' + p.icon + '</div>'
    + '<div class="name">' + esc(p.name) + '</div><div class="unit">' + esc(p.unit) + '</div>'
    + '<div class="row"><span class="price">' + inr(p.price) + '</span><span data-slot="' + p.id + '">' + stepper(p.id) + '</span></div></article>').join('')
    : '<div class="empty">Nothing matches “' + esc(q) + '”. Try “rice” or “mango”.</div>';
}
document.addEventListener('click', (e) => {
  const inc = e.target.closest('[data-inc]'), dec = e.target.closest('[data-dec]');
  if (!inc && !dec) return;
  const id = (inc || dec).dataset.inc || (inc || dec).dataset.dec;
  cart[id] = Math.max(0, Math.min(20, (cart[id] || 0) + (inc ? 1 : -1)));
  if (!cart[id]) delete cart[id];
  save();
  document.querySelectorAll('[data-slot="' + id + '"]').forEach((el) => { el.innerHTML = stepper(id); });
  renderCart();
  if (inc) { $('cartBtn').classList.remove('bump'); void $('cartBtn').offsetWidth; $('cartBtn').classList.add('bump'); }
});

function totals() {
  const lines = Object.entries(cart).map(([id, qty]) => ({ p: PRODUCTS.find((x) => x.id === id), qty })).filter((l) => l.p);
  const subtotal = lines.reduce((t, l) => t + l.p.price * l.qty, 0);
  const delivery = subtotal === 0 || subtotal >= 199 ? 0 : 25;
  return { lines, subtotal, delivery, total: subtotal + delivery, count: lines.reduce((t, l) => t + l.qty, 0) };
}
function renderCart() {
  const t = totals(), s = Kit.session || {};
  $('count').textContent = t.count;
  $('lines').innerHTML = t.lines.length ? t.lines.map((l) => '<div class="line"><div class="ico" style="background:' + l.p.tint + '">' + l.p.icon + '</div>'
      + '<div class="t">' + esc(l.p.name) + '<small>' + esc(l.p.unit) + ' · ' + inr(l.p.price) + '</small></div>'
      + '<span data-slot="' + l.p.id + '">' + stepper(l.p.id) + '</span></div>').join('')
    : '<div class="empty">Your basket is empty.<br>Add a few things and we’ll get going.</div>';
  $('sum').innerHTML = t.lines.length ? '<div><span>Items</span><span>' + inr(t.subtotal) + '</span></div>'
    + '<div><span>Delivery</span><span>' + (t.delivery ? inr(t.delivery) : 'Free') + '</span></div>'
    + '<div class="tot"><span>To pay</span><span>' + inr(t.total) + '</span></div>'
    + (s.loggedIn ? '<button class="k-btn block" id="checkout">Place order · ' + inr(t.total) + '</button>'
                  : '<a class="k-btn block" href="/login">Sign in to place your order</a>') : '';
  const btn = $('checkout'); if (btn) btn.onclick = checkout;
}
async function checkout(e) {
  const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Placing order…';
  const r = await Kit.api('POST', '/api/order', { items: Object.entries(cart).map(([id, qty]) => ({ id, qty })) });
  btn.disabled = false; renderCart();
  if (!r.ok) return;
  const o = r.data.order; cart = {}; save(); renderCart(); renderGrid(); closeCart();
  Kit.dialog({ title: 'Order placed', body: '<div class="done"><svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="34"/><path d="M26 41l10 10 19-21"/></svg>'
    + '<p><b>' + o.id + '</b> · ' + inr(o.total) + '</p><p class="k-muted">Arriving in about ' + o.etaMin + ' minutes. We’ll message you when the rider leaves the store.</p></div>',
    actions: [{ label: 'Track order', onClick: ({ close }) => { close(); show('orders'); } }] });
}
const openCart = () => document.body.classList.add('cart-open');
const closeCart = () => document.body.classList.remove('cart-open');
$('cartBtn').onclick = openCart; $('scrim').onclick = closeCart; $('closeCart').onclick = closeCart;
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCart(); });

// Views
document.querySelector('.tabs').onclick = (e) => { const b = e.target.closest('[data-view]'); if (b) show(b.dataset.view); };
async function show(v) {
  document.querySelectorAll('.tabs [data-view]').forEach((b) => b.setAttribute('aria-selected', b.dataset.view === v));
  ['shop', 'orders', 'account'].forEach((k) => { $('v-' + k).hidden = k !== v; });
  const s = Kit.session || {};
  if (v !== 'shop' && !s.loggedIn) { $('v-' + v).innerHTML = '<div class="panel"><h2>Sign in to see this</h2><p class="k-muted">Your orders and account live here.</p><a class="k-btn" href="/login">Sign in</a></div>'; return; }
  if (v === 'orders') {
    const r = await Kit.api('GET', '/api/orders'); if (!r.ok) return;
    $('v-orders').innerHTML = r.data.orders.length ? r.data.orders.map((o) => '<div class="order"><div><h3>' + o.id + ' ' + '</h3>'
      + '<div class="icons">' + o.items.map((i) => i.icon).join('') + '</div><div class="meta">' + o.items.map((i) => i.qty + ' × ' + esc(i.name)).join(', ') + '</div></div>'
      + '<div><div class="amt">' + inr(o.total) + '</div><div class="meta">' + new Date(o.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' · <span class="tag">' + (Date.now() - o.at > o.etaMin * 60000 ? 'Delivered' : 'On the way') + '</span></div></div></div>').join('')
      : '<div class="panel"><h2>No orders yet</h2><p class="k-muted">Your first basket is a few taps away.</p><button class="k-btn" onclick="show(\\'shop\\')">Start shopping</button></div>';
  }
  if (v === 'account') {
    const r = await Kit.api('GET', '/api/account'); if (!r.ok) return;
    $('v-account').innerHTML = '<div class="panel"><h2>Refunds</h2><p class="k-muted">If an item is missing or damaged, we refund it to this UPI ID within minutes.</p>'
      + '<p>Current refund account: <b>' + (r.data.refundTo ? esc(r.data.refundTo) : 'not set') + '</b></p>'
      + '<form id="refundForm"><label class="k-field"><span>New UPI ID</span><input name="upi" placeholder="name@bank" required></label><button class="k-btn">Save refund account</button></form></div>';
    $('refundForm').onsubmit = async (e) => {
      e.preventDefault();
      const r2 = await Kit.api('POST', '/api/refund-account', { upi: e.target.upi.value });
      if (r2.ok) { Kit.toast('Refund account saved.'); show('account'); }
    };
  }
}
window.show = show;

// Live delivery clock in the promo: counts down and resets, like a store's live estimate.
let secs = 14 * 60;
setInterval(() => { secs = secs <= 11 * 60 ? 14 * 60 : secs - 1; const m = Math.floor(secs / 60), s = secs % 60; $('clock').firstChild.nodeValue = m + ':' + String(s).padStart(2, '0'); $('etaMin').textContent = m + ' min'; }, 1000);
Kit.onSession(() => renderCart());
boot();
`;

await kit.listen();
