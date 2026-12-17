// Lifeline control plane.
//  - Health monitor: probes the primary IdP and flips NORMAL <-> OUTAGE with hysteresis.
//  - Login router:   apps send every login here; it picks PingOne or the backup IdP.
//  - Back-channel proxy (/primary/*): apps reach the primary through here; the chaos switch lives here.
//  - User sync:      copies customer profiles (same IDs) from the primary to the backup.
//  - Reconciliation: after failback, creates outage-time sign-ups in the primary.
//  - Dashboard:      live view for operators and for the demo.
import fs from 'node:fs';
import path from 'node:path';
import { createApp, fetchT, jsonReq } from '../lib/http.js';
import { JsonStore } from '../lib/store.js';
import { makeAdapter } from './primary-adapters.js';
import { PORTS, URLS, PRIMARY, BACKUP, TIMING, ADMIN_KEY, REDIRECT_URIS, ROOT, APPS, DATA_DIR } from '../config.js';

// Failover policy, kept across restarts:
//   'automatic' switch to the backup servers as soon as the primary fails its health checks
//   'approval'  raise an alert and wait for the tech team to approve the switch
const settings = new JsonStore(path.join(DATA_DIR, 'control-plane-settings.json'), {
  failoverPolicy: process.env.FAILOVER_POLICY === 'automatic' ? 'automatic' : 'approval',
});

const app = createApp('control-plane');
const admin = { 'x-admin-key': ADMIN_KEY };

const S = {
  auto: 'NORMAL',          // what the health monitor decided
  override: null,          // operator override: 'NORMAL' | 'OUTAGE' | null
  chaos: false,            // demo switch: make the primary unreachable
  chaosAt: null,
  consecutiveFails: 0,
  healthySince: null,
  outageStartedAt: null,
  lastChange: Date.now(),
  probes: [],
  events: [],
  stats: {},
  lastSync: null,
  lastDetectionMs: null,
  apps: {},               // app name -> latest {at, active:[sub], grace:[sub], low:[sub]}
  customers: [],          // combined, de-duplicated samples [{at, active, grace, low}] (newest first)
  pendingFailover: null,  // approval mode: { since, reason } while waiting for the tech team
};
const mode = () => S.override || S.auto;
const recent = (list, ms = 6 * 60 * 1000) => list.filter((x) => x.at > Date.now() - ms);

function event(source, type, detail = {}) {
  S.events.unshift({ at: new Date().toISOString(), source, type, detail });
  S.events.length = Math.min(S.events.length, 200);
  S.stats[type] = (S.stats[type] || 0) + 1;
}

// ---------------- Access to the primary (through the chaos switch) ----------------
class ChaosError extends Error {}
function primaryFetch(relPath, opts = {}, ms = TIMING.probeTimeoutMs) {
  if (S.chaos) return Promise.reject(new ChaosError('primary unreachable (demo outage switch on)'));
  return fetchT(PRIMARY.issuer + relPath, opts, ms);
}
function mgmtFetch(url, opts = {}) {
  if (S.chaos) return Promise.reject(new ChaosError('primary unreachable (demo outage switch on)'));
  return fetchT(url, opts, 8000);
}
const primary = makeAdapter({ primaryFetch, mgmtFetch });

// ---------------- Health monitor ----------------
function setAuto(next, reason) {
  if (next === 'OUTAGE') S.pendingFailover = null;
  if (S.auto === next) return;
  const prev = mode();
  S.auto = next;
  S.lastChange = Date.now();
  if (next === 'OUTAGE') {
    S.outageStartedAt = Date.now();
    if (S.chaosAt) S.lastDetectionMs = Date.now() - S.chaosAt;
  } else {
    S.outageStartedAt = null;
  }
  event('control-plane', 'mode_change', { from: prev, to: mode(), reason });
  if (next === 'NORMAL' && !S.override) reconcile().catch((e) => event('control-plane', 'reconcile_error', { error: e.message }));
}

async function probe() {
  const t0 = Date.now();
  let ok = false;
  let detail = '';
  try {
    const r = await primaryFetch('/.well-known/openid-configuration');
    ok = r.ok && (await r.json()).issuer === PRIMARY.issuer;
    if (!ok) detail = `HTTP ${r.status}`;
  } catch (e) { detail = e.name === 'TimeoutError' ? 'timeout' : e.message; }
  S.probes.unshift({ at: t0, ok, ms: Date.now() - t0, detail, mode: mode() });
  S.probes.length = Math.min(S.probes.length, 2000);

  if (ok) {
    S.consecutiveFails = 0;
    S.healthySince ||= Date.now();
    if (S.pendingFailover) {
      event('control-plane', 'failover_cancelled', { reason: 'primary recovered before approval', waitedSec: Math.round((Date.now() - S.pendingFailover.since) / 1000) });
      S.pendingFailover = null;
    }
    if (S.auto === 'OUTAGE' && Date.now() - S.healthySince >= TIMING.failbackStableMs) {
      setAuto('NORMAL', `primary healthy for ${Math.round(TIMING.failbackStableMs / 1000)}s`);
    }
  } else {
    S.consecutiveFails += 1;
    S.healthySince = null;
    if (S.auto === 'NORMAL' && S.consecutiveFails >= TIMING.failThreshold) {
      const reason = `${S.consecutiveFails} failed health checks: ${detail}`;
      if (settings.data.failoverPolicy === 'automatic') {
        setAuto('OUTAGE', `${reason}, switched automatically`);
      } else if (!S.pendingFailover) {
        S.pendingFailover = { since: Date.now(), reason };
        event('control-plane', 'failover_pending', { reason, waitingFor: 'tech team approval' });
      } else if (TIMING.approvalTimeoutMs && Date.now() - S.pendingFailover.since >= TIMING.approvalTimeoutMs) {
        setAuto('OUTAGE', `no approval within ${Math.round(TIMING.approvalTimeoutMs / 1000)}s, switched automatically`);
      }
    }
  }
}
setInterval(() => probe().catch(() => {}), TIMING.probeMs);

// ---------------- User sync and reconciliation ----------------
async function sync(trigger = 'schedule') {
  const users = await primary.listUsers();
  const r = await fetchT(`${URLS.backup}/admin/users`, jsonReq({ users }, admin), 5000);
  const j = await r.json();
  S.lastSync = { at: new Date().toISOString(), count: users.length, added: j.added };
  if (j.added || trigger !== 'schedule') event('control-plane', 'sync', { users: users.length, added: j.added, trigger });
  return S.lastSync;
}
setInterval(() => { if (mode() === 'NORMAL') sync().catch((e) => event('control-plane', 'sync_error', { error: e.message })); }, TIMING.syncMs);

async function reconcile() {
  const r = await fetchT(`${URLS.backup}/admin/pending`, { headers: admin }, 5000);
  const { users } = await r.json();
  for (const u of users) {
    try {
      const { primaryId } = await primary.createUser(u);
      await fetchT(`${URLS.backup}/admin/users/link`, jsonReq({ id: u.id, primaryId }, admin), 5000);
      event('control-plane', 'reconciled', { email: u.email, primaryId });
    } catch (e) {
      event('control-plane', 'reconcile_error', { email: u.email, error: e.message });
    }
  }
  return users.length;
}

// ---------------- Back-channel proxy to the primary ----------------
app.any('/primary/*', async (req, res, ctx) => {
  const rel = ctx.path.slice('/primary'.length) + ctx.search;
  const headers = {};
  for (const h of ['content-type', 'authorization', 'accept']) if (req.headers[h]) headers[h] = req.headers[h];
  try {
    const r = await primaryFetch(rel, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : ctx.raw }, 8000);
    const body = Buffer.from(await r.arrayBuffer());
    res.send(r.status, { 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'no-store' }, body);
  } catch (e) {
    res.json({ error: 'temporarily_unavailable', error_description: e.message }, 503);
  }
});

// ---------------- Login router ----------------
app.get('/route/login', (req, res, ctx) => {
  const { client, redirect_uri, state, nonce, prompt } = ctx.query;
  if (!REDIRECT_URIS[client]?.includes(redirect_uri)) return res.html('<h1>Unknown client or redirect URI</h1>', 400);
  const outage = mode() === 'OUTAGE';
  const idp = outage ? BACKUP : PRIMARY;
  const c = idp.clients[client];
  if (!c?.id) return res.html(`<h1>${idp.label} has no client registered for ${client}</h1>`, 500);
  const u = new URL(idp.authorizeUrl);
  u.search = new URLSearchParams({
    client_id: c.id, redirect_uri, response_type: 'code', scope: idp.scope,
    state: `${outage ? 'backup' : 'primary'}.${state}`, nonce, ...(prompt ? { prompt } : {}),
  }).toString();
  S.stats[outage ? 'routed_backup' : 'routed_primary'] = (S.stats[outage ? 'routed_backup' : 'routed_primary'] || 0) + 1;
  res.redirect(u.toString());
});

// ---------------- API ----------------
app.get('/api/mode', (req, res) => res.json({ mode: mode() }));

app.get('/api/state', (req, res) => res.json({
  mode: mode(), auto: S.auto, override: S.override, chaos: S.chaos,
  failoverPolicy: settings.data.failoverPolicy, pendingFailover: S.pendingFailover,
  primary: { label: PRIMARY.label, kind: PRIMARY.kind, issuer: PRIMARY.issuer },
  consecutiveFails: S.consecutiveFails, healthySince: S.healthySince, outageStartedAt: S.outageStartedAt,
  lastDetectionMs: S.lastDetectionMs, probes: recent(S.probes), events: S.events.slice(0, 60),
  customers: recent(S.customers), now: Date.now(),
  apps: Object.values(APPS).map((a) => ({ name: a.name, label: a.label, url: a.url, online: !!S.apps[a.name] && Date.now() - S.apps[a.name].at < 6000 })),
  stats: S.stats, lastSync: S.lastSync,
  config: { probeMs: TIMING.probeMs, failThreshold: TIMING.failThreshold, failbackStableMs: TIMING.failbackStableMs },
  urls: URLS,
}));

// Apps report which customers they hold sessions for. One customer signed in to three apps
// (single sign-on) counts once on the "customers online" trace.
app.post('/api/apps/heartbeat', (req, res, ctx) => {
  const { source, active = [], grace = [], low = [] } = ctx.body;
  if (!source) return res.json({ error: 'source required' }, 400);
  const arr = (x) => (Array.isArray(x) ? x.map(String).slice(0, 5000) : []);
  S.apps[String(source).slice(0, 40)] = { at: Date.now(), active: arr(active), grace: arr(grace), low: arr(low) };
  res.json({ ok: true });
});
setInterval(() => {
  const fresh = Object.values(S.apps).filter((a) => Date.now() - a.at < 6000);
  if (!fresh.length) return;
  const all = new Set(), grace = new Set(), low = new Set();
  for (const a of fresh) {
    a.active.forEach((x) => all.add(x));
    a.grace.forEach((x) => { all.add(x); grace.add(x); });
    a.low.forEach((x) => low.add(x));
  }
  S.customers.unshift({ at: Date.now(), active: all.size - grace.size, grace: grace.size, low: low.size });
  S.customers.length = Math.min(S.customers.length, 2000);
}, 2000);

app.post('/api/events', (req, res, ctx) => {
  const { source = 'unknown', type, detail } = ctx.body;
  if (type) event(String(source).slice(0, 40), String(type).slice(0, 40), detail || {});
  res.json({ ok: true });
});

app.post('/api/chaos', async (req, res, ctx) => {
  const down = ctx.body.down === true || ctx.body.down === 'true';
  S.chaos = down;
  S.chaosAt = down ? Date.now() : null;
  if (PRIMARY.kind === 'mock') {
    // Also take the mock's login pages down, so a browser sees the outage too.
    await fetchT(`${URLS.mock}/admin/outage`, jsonReq({ down }, admin), 2000).catch(() => {});
  }
  event('control-plane', down ? 'chaos_on' : 'chaos_off', {});
  res.json({ chaos: S.chaos });
});

// Automatic failover switch. Turning it on while a failover is waiting for approval switches now.
app.post('/api/failover-policy', (req, res, ctx) => {
  const policy = ctx.body.policy === 'approval' ? 'approval' : 'automatic';
  if (settings.data.failoverPolicy !== policy) {
    settings.data.failoverPolicy = policy;
    settings.save();
    event('control-plane', 'failover_policy', { policy: policy === 'automatic' ? 'automatic (no approval needed)' : 'tech team approval required' });
    if (policy === 'automatic' && S.pendingFailover) setAuto('OUTAGE', 'automatic failover turned on while an outage was waiting for approval');
  }
  res.json({ policy, mode: mode() });
});

// Approval mode: the tech team approves the switch to the backup servers.
app.post('/api/failover/approve', (req, res) => {
  if (!S.pendingFailover) return res.json({ error: 'No failover is waiting for approval.' }, 409);
  const waited = Math.round((Date.now() - S.pendingFailover.since) / 1000);
  setAuto('OUTAGE', `approved by the tech team after ${waited}s`);
  res.json({ mode: mode() });
});

app.post('/api/override', (req, res, ctx) => {
  const m = ctx.body.mode;
  const prev = mode();
  S.override = m === 'NORMAL' || m === 'OUTAGE' ? m : null;
  if (S.override === 'OUTAGE') S.pendingFailover = null;
  if (prev !== mode()) event('control-plane', 'mode_change', { from: prev, to: mode(), reason: `operator override (${m})` });
  res.json({ mode: mode(), override: S.override });
});

app.get('/api/directory', async (req, res) => {
  try { res.json(await (await fetchT(`${URLS.backup}/admin/directory`, { headers: admin }, 3000)).json()); } catch (e) { res.json({ error: e.message }, 502); }
});

app.post('/api/sync', async (req, res) => {
  try { res.json(await sync('manual')); } catch (e) { res.json({ error: e.message }, 502); }
});
app.post('/api/reconcile', async (req, res) => {
  try { res.json({ processed: await reconcile() }); } catch (e) { res.json({ error: e.message }, 502); }
});

// Dashboard: a standalone page (services/dashboard.html), read on each request so edits show on reload.
const DASHBOARD_FILE = path.join(ROOT, 'services', 'dashboard.html');
app.get('/', (req, res) => res.html(fs.readFileSync(DASHBOARD_FILE, 'utf8')));

await app.listen(PORTS.cp);
console.log(`[control-plane] listening on ${URLS.cp} (primary: ${PRIMARY.label} ${PRIMARY.issuer})`);
probe().catch(() => {});
// Initial sync once the primary answers.
(async function firstSync(attempt = 0) {
  try { await sync('startup'); } catch (e) { if (attempt < 20) setTimeout(() => firstSync(attempt + 1), 2000); else event('control-plane', 'sync_error', { error: e.message }); }
})();
