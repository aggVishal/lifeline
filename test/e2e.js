// End-to-end test of the full outage story, with fast timings.
// Run: npm test   (starts all services on their normal ports with a temporary data folder)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lifeline-test-'));
const env = {
  ...process.env, DATA_DIR, PRIMARY: 'mock', LIFELINE_IGNORE_DOTENV: '1', BACKUP_DIRECTORY_FILE: path.join(ROOT, 'test', 'fixtures', 'backup-directory.js'),
  PROBE_MS: '300', FAIL_THRESHOLD: '3', FAILBACK_STABLE_MS: '1500', ACCESS_TTL_SEC: '2', SYNC_MS: '600000', GRACE_RETRY_MS: '1000',
};
const SHOP = 'http://localhost:3000', BANK = 'http://localhost:3001', SUPPORT = 'http://localhost:3002', CP = 'http://localhost:4000', BACKUP = 'http://localhost:4200', MOCK = 'http://localhost:4100';
const ADMIN = { 'x-admin-key': 'dev-admin-key' };

const children = ['mock-ping', 'backup-idp', 'control-plane', 'shop-app', 'bank-app', 'support-app'].map((s) => {
  const c = spawn(process.execPath, [path.join(ROOT, 'services', `${s}.js`)], { env });
  c.stderr.on('data', (d) => process.stderr.write(`[${s}] ${d}`));
  return c;
});
const cleanup = () => { children.forEach((c) => c.kill()); fs.rmSync(DATA_DIR, { recursive: true, force: true }); };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
function check(cond, label) {
  if (!cond) throw new Error(`FAILED: ${label}`);
  passed += 1;
  console.log(`  \x1b[32m✓\x1b[0m ${label}`);
}
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await fn()) return; } catch { /* retry */ } await sleep(150); }
  throw new Error(`timed out waiting for: ${label}`);
}

// A tiny browser: cookie jar + redirect following + HTML form helper.
function browser() {
  const jar = {};
  async function go(url, opts = {}) {
    for (let i = 0; i < 10; i++) {
      const headers = { ...(opts.headers || {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') };
      const r = await fetch(url, { ...opts, headers, redirect: 'manual' });
      for (const c of r.headers.getSetCookie()) {
        const [kv, ...attrs] = c.split(';');
        const [k, v] = kv.split('=');
        if (attrs.some((a) => a.trim() === 'Max-Age=0')) delete jar[k.trim()]; else jar[k.trim()] = v;
      }
      if (r.status >= 300 && r.status < 400) { url = new URL(r.headers.get('location'), url).toString(); opts = {}; continue; }
      return { status: r.status, url, text: await r.text() };
    }
    throw new Error('too many redirects');
  }
  function submit(pageRes, action, fields) {
    const hiddenFields = {};
    for (const m of pageRes.text.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) {
      hiddenFields[m[1]] = m[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    }
    return go(new URL(action, pageRes.url).toString(), {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...hiddenFields, ...fields }).toString(),
    });
  }
  const session = async (base = SHOP) => JSON.parse((await go(`${base}/api/session`)).text);
  const api = async (url, body) => {
    const r = await go(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, json: JSON.parse(r.text || '{}') };
  };
  return { go, submit, session, api, jar };
}
const cpState = async () => (await fetch(`${CP}/api/state`)).json();
const chaos = (down) => fetch(`${CP}/api/chaos`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ down }) });
const BACKUP_EMAIL = { 'meera@example.com': 'meera.iyer.backup@example.com', 'arjun@example.com': 'arjun.mehta.backup@example.com' };
async function otpLogin(b, email, expectTo = BACKUP_EMAIL[email] || email, app = SHOP) {
  const loginPage = await b.go(`${app}/login`);
  if (!loginPage.url.startsWith(BACKUP)) throw new Error(`expected backup IdP, got ${loginPage.url}`);
  const codePage = await b.submit(loginPage, '/otp/send', { email });
  let sent = null; // codes are sent in the background, so wait briefly for it
  for (let i = 0; i < 20 && !sent; i++) {
    const { outbox } = await (await fetch(`${BACKUP}/admin/outbox`, { headers: ADMIN })).json();
    sent = outbox.find((m) => m.to === expectTo);
    if (!sent) await sleep(100);
  }
  if (!sent) throw new Error(`no code was sent to ${expectTo}`);
  otpLogin.lastPage = codePage;
  const code = sent.code;
  return b.submit(codePage, '/otp/verify', { code });
}

try {
  console.log('Starting services…');
  await until(async () => (await Promise.all([SHOP, BANK, SUPPORT].map((u) => fetch(`${u}/api/session`)))).every((r) => r.ok) && (await fetch(`${CP}/api/state`)).ok, 'services up');

  console.log('\n1. Normal operation');
  await until(async () => (await cpState()).lastSync?.count === 3, 'initial user sync');
  check(true, 'control plane synced 3 customers from the primary to the backup');
  const backupUsers = (await (await fetch(`${BACKUP}/admin/users`, { headers: ADMIN })).json()).users;
  const mockUsers = (await (await fetch(`${MOCK}/admin/users`, { headers: ADMIN })).json()).users;
  check(mockUsers.every((m) => backupUsers.some((b) => b.id === m.id)), 'backup has the same customer IDs as the primary');

  const priya = browser();
  const pingLogin = await priya.go(`${SHOP}/login`);
  check(pingLogin.url.startsWith(MOCK), 'login router sends customers to the primary (mock PingOne)');
  await priya.submit(pingLogin, '/login', { email: 'priya@example.com', password: 'Password123!' });
  let s = await priya.session();
  check(s.loggedIn && s.idp === 'primary' && !s.lowAssurance, 'Priya is signed in through the primary with full assurance');
  await sleep(2200);
  s = await priya.session();
  check(s.status === 'active', 'token refresh through the control plane proxy works');
  await priya.go(`${BANK}/login`);
  s = await priya.session(BANK);
  check(s.loggedIn && s.idp === 'primary' && s.sub === (await priya.session()).sub, 'single sign-on: Priya opens the Bank without signing in again');
  await until(async () => { const c = (await cpState()).customers[0]; return c && c.active === 1; }, 'customer count', 6000);
  check(true, 'dashboard counts Priya once although she is signed in to two apps');

  console.log('\n2. Pull the plug on Ping');
  const post = (u, b) => fetch(`${CP}${u}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) });
  check((await cpState()).failoverPolicy === 'approval', 'by default, failover waits for tech team approval');
  await chaos(true);
  await until(async () => (await cpState()).pendingFailover, 'outage detected');
  await sleep(1000);
  let st0 = await cpState();
  check(st0.mode === 'NORMAL' && st0.pendingFailover, 'approval mode: outage detected, customers stay on PingOne until someone approves');
  const t0 = Date.now();
  await post('/api/failover-policy', { policy: 'automatic' });
  st0 = await cpState();
  check(st0.mode === 'OUTAGE' && !st0.pendingFailover, 'turning on automatic failover switches to the backup servers straight away');
  check(st0.events.some((e) => e.type === 'mode_change' && /automatic failover turned on/.test(e.detail.reason)), 'the switch is logged with its reason');
  void t0;
  await sleep(2200); // Priya's access token expires; refresh now fails
  s = await priya.session();
  check(s.loggedIn && s.status === 'grace', 'Priya stays signed in (grace mode) although the primary is down');
  const order = await priya.api(`${SHOP}/api/order`, { items: [{ id: 'airfryer', qty: 1 }] });
  check(order.status === 200 && order.json.order?.total === 6499, 'Priya can still buy a ₹6,499 air fryer (her original sign-in was full assurance)');

  console.log('\n3. New sign-ins during the outage');
  const meera = browser();
  await otpLogin(meera, 'meera@example.com');
  check(otpLogin.lastPage.text.includes('backup email saved on it') && !otpLogin.lastPage.text.includes('meera.iyer.backup'),
    'the code goes to Meera’s backup email, which is never shown on screen');
  const { outbox: ob } = await (await fetch(`${BACKUP}/admin/outbox`, { headers: ADMIN })).json();
  check(!ob.some((m) => m.to === 'meera@example.com'), 'nothing is sent to her normal sign-in email');
  s = await meera.session();
  check(Array.isArray(s.groups) && s.groups.includes('saffron-shoppers') && s.groups.includes('nimbus-subscribers'), 'her groups from the backup directory are in the session');
  const meeraPrimaryId = mockUsers.find((u) => u.email === 'meera@example.com').id;
  check(s.loggedIn && s.idp === 'backup' && s.lowAssurance, 'Meera signs in through the backup IdP with an emailed code');
  check(s.sub === meeraPrimaryId, 'Meera has the same customer ID as in the primary');
  const small = await meera.api(`${SHOP}/api/order`, { items: [{ id: 'mango', qty: 2 }, { id: 'rice', qty: 1 }] });
  check(small.status === 200 && small.json.order, 'backup sign-in can place a small grocery order');
  const big = await meera.api(`${SHOP}/api/order`, { items: [{ id: 'cookware', qty: 1 }] });
  check(big.status === 200 && big.json.order?.total === 8999, 'backup sign-in can place an ₹8,999 order (no limits)');
  const payout = await meera.api(`${SHOP}/api/refund-account`, { upi: 'meera@okbank' });
  check(payout.status === 200 && payout.json.refundTo, 'backup sign-in can change the refund account');
  await meera.go(`${SUPPORT}/login`);
  s = await meera.session(SUPPORT);
  check(s.loggedIn && s.idp === 'backup', 'single sign-on on the backup IdP: Meera opens Support with no second code');
  const ticket = await meera.api(`${SUPPORT}/api/tickets`, { topic: 'slow', message: 'Video calls keep freezing' });
  check(ticket.status === 200 && ticket.json.ticket?.id, 'help centre works on backup sign-in');
  const email = await meera.api(`${SUPPORT}/api/contact-email`, { email: 'new@example.com' });
  check(email.status === 200 && email.json.contactEmail === 'new@example.com', 'backup sign-in can change the contact email');
  await meera.go(`${BANK}/login`);
  const transfer = await meera.api(`${BANK}/api/transfer`, { payeeId: 'p1', amount: 5000 });
  check(transfer.status === 200 && transfer.json.ref, 'backup sign-in can send money at the bank');
  const bal = JSON.parse((await meera.go(`${BANK}/api/overview`)).text);
  check(bal.balance > 0 && bal.tx.length > 5, 'bank still shows balance and transactions on backup sign-in');

  // Only customers in the backup directory may get a code. Anyone else gets nothing, and the page
  // looks exactly the same, so it can't be used to find out which emails have accounts.
  const outboxSize = async () => (await (await fetch(`${BACKUP}/admin/outbox`, { headers: ADMIN })).json()).outbox.length;
  const tryEmail = async (email) => {
    const b = browser();
    const before = await outboxSize();
    const page = await b.submit(await b.go(`${SHOP}/login`), '/otp/send', { email });
    await sleep(400);
    return { b, page, sent: (await outboxSize()) - before };
  };
  const stranger = await tryEmail('someone.else@gmail.com');
  check(stranger.sent === 0, 'an email that is not in the backup directory gets no code at all');
  const genericText = (t) => t.replace(/someone\.else@gmail\.com|meera@example\.com|ravi@example\.com/g, 'X').replace(/value="[^"]*"/g, '').replace(/(state|nonce)=[^&"]*/g, '');
  const known = await tryEmail('meera@example.com');
  check(known.sent === 1 && stranger.page.status === known.page.status && genericText(stranger.page.text) === genericText(known.page.text),
    'the page looks identical for known and unknown emails (no account guessing)');
  const guess = await stranger.b.submit(stranger.page, '/otp/verify', { code: '123456' });
  check(guess.status === 401 && !(await stranger.b.session()).loggedIn, 'a guessed code for an unknown email never works');
  await fetch(`${BACKUP}/admin/users`, { method: 'POST', headers: { ...ADMIN, 'content-type': 'application/json' }, body: JSON.stringify({ users: [{ id: 'p1-ravi', email: 'ravi@example.com', name: 'Ravi Kumar' }] }) });
  const ravi = await tryEmail('ravi@example.com');
  check(ravi.sent === 0, 'a PingOne customer missing from the backup directory gets no code either');
  const pending = (await (await fetch(`${BACKUP}/admin/pending`, { headers: ADMIN })).json()).users;
  check(pending.length === 0, 'no accounts are created during the outage');

  // App access comes from the backup directory: Arjun's groups give him the Bank and Nimbus Fibre, not Saffron Market.
  const arjunB = browser();
  const denied = await otpLogin(arjunB, 'arjun@example.com', undefined, SHOP);
  check(denied.status === 403 && denied.text.includes('have access to Saffron Market') && !(await arjunB.session()).loggedIn,
    'Arjun is refused at Saffron Market: none of his groups is linked to it');
  await otpLogin(arjunB, 'arjun@example.com', undefined, BANK);
  check((await arjunB.session(BANK)).loggedIn, 'Arjun can sign in to Kestrel Bank (his group is linked to it)');
  const ssoDenied = await arjunB.go(`${SHOP}/login`);
  check(ssoDenied.status === 403 && !(await arjunB.session()).loggedIn, 'single sign-on can’t carry him into Saffron Market either');
  await arjunB.go(`${SUPPORT}/login`);
  check((await arjunB.session(SUPPORT)).loggedIn, 'single sign-on takes him into Nimbus Fibre, which his groups allow');
  const dirView = await (await fetch(`${CP}/api/directory`)).json();
  check(dirView.groups.some((g) => g.id === 'kestrel-account-holders' && g.apps.includes('bank'))
    && dirView.users.find((u) => u.email === 'arjun@example.com').apps.join() === 'bank,support', 'the dashboard shows group-to-app links and each customer’s apps');

  console.log('\n4. Ping comes back');
  check((await cpState()).failoverPolicy === 'automatic', 'the automatic setting is remembered');
  const t1 = Date.now();
  await chaos(false);
  await until(async () => (await cpState()).mode === 'NORMAL', 'failback');
  check(Date.now() - t1 >= 1500, `failback waited for a stable period (${((Date.now() - t1) / 1000).toFixed(1)}s)`);
  await until(async () => (await priya.session()).status === 'active', 'Priya recovers', 5000);
  s = await priya.session();
  check(s.loggedIn && s.status === 'active', 'Priya\'s session recovers to normal with no re-login');
  const st = await cpState();
  check(st.stats.grace_started >= 1 && st.stats.grace_recovered >= 1, 'dashboard counted the kept-alive session and its recovery');
  const relogin = await browser().go(`${SHOP}/login`);
  check(relogin.url.startsWith(MOCK), 'logins go to the primary again');

  console.log('\n5. Security: a revoked session is never kept alive');
  const arjun = browser();
  await arjun.submit(await arjun.go(`${SHOP}/login`), '/login', { email: 'arjun@example.com', password: 'Password123!' });
  const arjunId = (await arjun.session()).sub;
  await fetch(`${MOCK}/admin/revoke-user`, { method: 'POST', headers: { ...ADMIN, 'content-type': 'application/json' }, body: JSON.stringify({ sub: arjunId }) });
  await sleep(2200);
  s = await arjun.session();
  check(!s.loggedIn, 'Arjun is logged out after the primary revokes his tokens (revoked ≠ outage)');

  console.log('\n6. Sign-out ends single sign-on');
  const out = await priya.go(`${SHOP}/logout`);
  check(out.url.startsWith(SHOP), 'sign-out goes through the IdP sign-off and back to the app');
  const again = await priya.go(`${SHOP}/login`);
  check(again.url.startsWith(MOCK) && again.text.includes('password'), 'after sign-out, the next sign-in asks for a password again');

  console.log(`\n\x1b[32mAll ${passed} checks passed.\x1b[0m`);
  cleanup();
  process.exit(0);
} catch (e) {
  console.error(`\n\x1b[31m${e.message}\x1b[0m`);
  cleanup();
  process.exit(1);
}
