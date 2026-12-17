// Shared scaffolding for the demo customer apps (Saffron Market, Kestrel Bank, Nimbus Fibre).
// Server side: sign-in through the Lifeline router, sessions, sign-out, JSON API helpers.
// Browser side: lib/kit-client.js + lib/kit.css (live session chip, outage banner, toasts, dialogs).
// Each app supplies its own page (css/body/js) and JSON endpoints.
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './http.js';
import { createLifelineClient } from './lifeline-client.js';
import { APPS, URLS, PRIMARY, BACKUP, PRIMARY_BACKCHANNEL, DATA_DIR, TIMING, ROOT } from '../config.js';

export const inr = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const KIT_JS = path.join(ROOT, 'lib', 'kit-client.js');
const KIT_CSS = path.join(ROOT, 'lib', 'kit.css');

export function createDemoApp(appName, { page }) {
  const A = APPS[appName];
  if (!A) throw new Error(`unknown app ${appName}`);
  const SID = `${appName}_sid`;
  const LOGIN = `${appName}_login`;

  const ll = createLifelineClient({
    clientName: appName,
    redirectUri: A.redirectUri,
    controlPlaneUrl: URLS.cp,
    dataDir: DATA_DIR,
    graceMs: TIMING.graceMs,
    retryEveryMs: TIMING.graceRetryMs,
    idps: {
      primary: {
        issuer: PRIMARY.issuer,
        tokenUrl: `${PRIMARY_BACKCHANNEL}/token`, // back channel goes through the control plane
        jwksUrl: `${PRIMARY_BACKCHANNEL}/jwks`,
        signoffUrl: PRIMARY.signoffUrl,           // front channel: the browser goes straight to the IdP
        client: PRIMARY.clients[appName],
        lowAssurance: false,
      },
      backup: {
        issuer: BACKUP.issuer,
        tokenUrl: `${BACKUP.issuer}/token`,
        jwksUrl: `${BACKUP.issuer}/jwks`,
        signoffUrl: BACKUP.signoffUrl,
        client: BACKUP.clients[appName],
        lowAssurance: true,
      },
    },
  });

  const app = createApp(appName);
  const load = async (ctx) => {
    const { session, status } = await ll.getSession(ctx.cookies[SID]);
    return { s: session, status };
  };

  // ---------------- Page ----------------
  app.get('/', (req, res, ctx) => {
    const p = page();
    const boot = {
      app: appName, label: A.label,
      flash: ctx.query.msg || (ctx.query.error ? `error:${ctx.query.error}` : ''),
      apps: Object.values(APPS).map((o) => ({ name: o.name, label: o.label, kind: o.kind, url: o.url })),
    };
    res.html(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${p.title}</title>${p.favicon ? `<link rel="icon" href="${p.favicon}">` : ''}
<link rel="stylesheet" href="/_kit.css"><style>${p.css}</style></head>
<body class="app-${appName}">${p.body}
<script>window.BOOT=${JSON.stringify(boot).replace(/</g, '\\u003c')}</script>
<script src="/_kit.js"></script><script>${p.js}</script></body></html>`);
  });
  app.get('/_kit.js', (req, res) => res.send(200, { 'content-type': 'text/javascript; charset=utf-8' }, fs.readFileSync(KIT_JS)));
  app.get('/_kit.css', (req, res) => res.send(200, { 'content-type': 'text/css; charset=utf-8' }, fs.readFileSync(KIT_CSS)));

  // ---------------- Sign-in ----------------
  const startLogin = (res, prompt) => {
    const { url, cookie } = ll.startLogin({ prompt });
    res.cookie(LOGIN, cookie, { maxAge: 600 });
    res.redirect(url);
  };
  app.get('/login', (req, res) => startLogin(res));

  app.get('/callback', async (req, res, ctx) => {
    try {
      const s = await ll.finishLogin(ctx.query, ctx.cookies[LOGIN]);
      res.clearCookie(LOGIN);
      res.cookie(SID, s.id);
      res.redirect('/');
    } catch (e) {
      console.error(`[${appName}] sign-in failed:`, e.message);
      res.redirect(`/?error=${encodeURIComponent(e.message)}`);
    }
  });

  app.get('/logout', async (req, res, ctx) => {
    const signoff = await ll.logout(ctx.cookies[SID], A.postLogoutUri);
    res.clearCookie(SID);
    res.redirect(signoff || '/?msg=signed_out');
  });

  // Upgrade from backup sign-in to full sign-in once the primary is back.
  app.get('/relogin', async (req, res, ctx) => {
    await ll.logout(ctx.cookies[SID], A.postLogoutUri);
    res.clearCookie(SID);
    startLogin(res);
  });

  // Live session state for the browser (polled every few seconds) and for the automated test.
  app.get('/api/session', async (req, res, ctx) => {
    const { s, status } = await load(ctx);
    const mode = await ll.controlPlaneMode();
    const base = { mode };
    if (!s) {
      if (ctx.cookies[SID]) res.clearCookie(SID);
      return res.json({ ...base, loggedIn: false, status });
    }
    res.json({
      ...base, loggedIn: true, status, email: s.email, name: s.name, sub: s.sub, idp: s.idp,
      lowAssurance: s.lowAssurance, groups: s.groups || [], signedInVia: s.idp === 'primary' ? PRIMARY.label : 'Backup sign-in (email code)',
    });
  });

  // ---------------- JSON API helpers ----------------
  // Handler returns a plain object (200), { blocked: 'why' } (403) or { error: 'why' } (400).
  function api(method, route, handler) {
    app[method](route, async (req, res, ctx) => {
      const { s, status } = await load(ctx);
      if (!s) return res.json({ error: 'signed_out', message: 'Your session ended. Sign in again.' }, 401);
      try {
        const out = await handler({ s, status, body: ctx.body, query: ctx.query, path: ctx.path });
        if (out?.blocked) return res.json({ blocked: true, message: out.blocked }, 403);
        if (out?.error) return res.json({ error: out.error }, 400);
        res.json(out ?? { ok: true });
      } catch (e) {
        console.error(`[${appName}] ${route}:`, e.message);
        res.json({ error: 'Something went wrong on our side. Try again.' }, 500);
      }
    });
  }

  return {
    app, ll, A, report: ll.report,
    get: (route, h) => api('get', route, h),
    post: (route, h) => api('post', route, h),
    async listen() {
      if (PRIMARY.kind === 'pingone' && !PRIMARY.clients[appName]?.id) {
        console.warn(`[${appName}] no PingOne client configured: set PINGONE_${A.key}_CLIENT_ID / _CLIENT_SECRET (npm run pingone:setup)`);
      }
      await app.listen(A.port);
      console.log(`[${appName}] ${A.label} listening on ${A.url}`);
    },
  };
}
