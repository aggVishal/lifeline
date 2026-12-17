// A minimal OpenID Connect provider (authorization code + refresh token grants).
// Used twice: as the local mock of PingOne, and as Lifeline's backup IdP.
// Deliberately small and readable; it is not a general-purpose, certified OIDC server.
import crypto from 'node:crypto';
import { createApp } from './http.js';
import { loadOrCreateKey, sign, verify } from './jwt.js';
import { JsonStore } from './store.js';
import { page, esc, hidden } from './ui.js';
import { ADMIN_KEY } from '../config.js';

const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
const AUTHZ_PARAMS = ['client_id', 'redirect_uri', 'state', 'nonce', 'scope', 'response_type'];

export function createIdp(opts) {
  const {
    name, label, tag = '', accent, issuer, keyFile, usersFile, clients,
    method = 'password', acr, accessTtlSec, refreshTtlSec,
    allowSignup = false, sendEmail = async () => {}, onEvent = () => {},
    // Where to send the one-time code: (email, existingUser) => { to, masked, kind } or { error }
    resolveRecipient = (email) => ({ to: email, masked: email, kind: 'primary' }),
    // Extra ID-token claims for a user, e.g. groups
    extraClaims = () => ({}),
    // App access: (user, clientId) => true if this user may sign in to this client (app)
    canAccess = () => true,
    // Optional custom sign-in page: ({ params, step, email, error, sentTo, refused, denied }) => full HTML
    renderLogin = null,
  } = opts;

  const app = createApp(name);
  const key = loadOrCreateKey(keyFile);
  const users = new JsonStore(usersFile, { users: {} });
  const codes = new Map();    // code -> grant
  const refresh = new Map();  // refresh token -> { sub, client_id, scope, exp }
  const otps = new Map();     // email -> { code, exp, attempts }
  const ssoSessions = new Map(); // SSO session id -> { sub, amr, exp }  (sign in once, all apps)
  const SSO_COOKIE = `${name.replace(/\W/g, '_')}_sso`;
  const state = { down: false };

  const findByEmail = (email) => Object.values(users.data.users).find((u) => u.email.toLowerCase() === String(email).toLowerCase());
  const isAdmin = (req) => req.headers['x-admin-key'] === ADMIN_KEY;
  const shell = (title, body) => page(title, body, { brand: label, tag, accent });

  // Simulated outage: everything except /admin answers 503.
  app.before((req, res, ctx) => {
    if (state.down && !ctx.path.startsWith('/admin')) {
      res.html(shell('Unavailable', '<div class="card narrow"><h1>503: service unavailable</h1><p class="muted">Simulated outage.</p></div>'), 503);
      return false;
    }
  });

  // ---------------- Discovery ----------------
  app.get('/.well-known/openid-configuration', (req, res) => res.json({
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    userinfo_endpoint: `${issuer}/userinfo`,
    jwks_uri: `${issuer}/jwks`,
    revocation_endpoint: `${issuer}/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
    scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
  }));
  app.get('/jwks', (req, res) => res.json({ keys: [key.publicJwk] }));
  app.get('/health', (req, res) => res.json({ ok: true, issuer }));

  // ---------------- Authorization ----------------
  function checkAuthz(q) {
    const client = clients[q.client_id];
    if (!client) return 'unknown client_id';
    if (!client.redirectUris.includes(q.redirect_uri)) return 'redirect_uri not registered';
    if ((q.response_type || 'code') !== 'code') return 'only response_type=code is supported';
    return null;
  }
  const pick = (src) => Object.fromEntries(AUTHZ_PARAMS.filter((k) => src[k] != null).map((k) => [k, src[k]]));
  const errorPage = (res, msg) => res.html(shell('Error', `<div class="card narrow"><h1>Sign-in error</h1><p>${esc(msg)}</p></div>`), 400);

  function loginPage(params, { error = '', step = 'start', email = '', sentTo = null } = {}) {
    const err = error ? `<div class="banner bad">${esc(error)}</div>` : '';
    let formHtml;
    if (method === 'password') {
      formHtml = `<form method="post" action="/login">${hidden(params)}
        <label>Email</label><input type="email" name="email" value="${esc(email)}" required autofocus>
        <label>Password</label><input type="password" name="password" required>
        <p><button type="submit">Sign in</button></p></form>`;
    } else if (step === 'start') {
      formHtml = `<form method="post" action="/otp/send">${hidden(params)}
        <label>Email</label><input type="email" name="email" value="${esc(email)}" required autofocus>
        <p><button type="submit">Email me a sign-in code</button></p></form>`;
    } else {
      const where = sentTo?.kind === 'backup' ? `your backup email <b>${esc(sentTo.masked)}</b>`
        : sentTo?.kind === 'signup' ? `<b>${esc(email)}</b> to confirm it’s yours` : `<b>${esc(sentTo?.masked || email)}</b>`;
      formHtml = `<p class="small muted">Signing in as <b>${esc(email)}</b>. We sent a 6-digit code to ${where}.</p>
        <form method="post" action="/otp/verify">${hidden({ ...params, email })}
        <label>Code</label><input type="text" name="code" inputmode="numeric" maxlength="6" required autofocus>
        <p><button type="submit">Verify and continue</button></p></form>`;
    }
    const intro = opts.loginIntro ? `<div class="banner warn small">${opts.loginIntro}</div>` : '';
    return shell('Sign in', `<div class="card narrow"><h1>Sign in</h1>${intro}${err}${formHtml}</div>`);
  }

  const signInPage = (params, o = {}) => (renderLogin ? renderLogin({ params, ...o }) : loginPage(params, o));

  function finish(res, params, user, amr, { startSso = true } = {}) {
    if (startSso) {
      const sid = rand();
      ssoSessions.set(sid, { sub: user.id, amr, exp: Date.now() + refreshTtlSec * 1000 });
      res.cookie(SSO_COOKIE, sid, { maxAge: refreshTtlSec });
    }
    const code = rand();
    codes.set(code, { ...pick(params), sub: user.id, amr, exp: now() + 60 });
    const u = new URL(params.redirect_uri);
    u.searchParams.set('code', code);
    if (params.state) u.searchParams.set('state', params.state);
    res.redirect(u.toString());
  }

  app.get('/authorize', (req, res, ctx) => {
    const problem = checkAuthz(ctx.query);
    if (problem) return errorPage(res, problem);
    // Single sign-on: an existing session at this IdP signs the user straight in to another app.
    const sso = ssoSessions.get(ctx.cookies[SSO_COOKIE]);
    if (sso && sso.exp > Date.now() && ctx.query.prompt !== 'login' && users.data.users[sso.sub]) {
      const ssoUser = users.data.users[sso.sub];
      if (!canAccess(ssoUser, ctx.query.client_id)) {
        onEvent('access_denied', { email: ssoUser.email, app: ctx.query.client_id, via: 'single sign-on' });
        return res.html(signInPage(pick(ctx.query), { email: ssoUser.email, denied: true }), 403);
      }
      onEvent('sso_login', { email: ssoUser.email, client: ctx.query.client_id });
      return finish(res, pick(ctx.query), users.data.users[sso.sub], sso.amr, { startSso: false });
    }
    res.html(signInPage(pick(ctx.query)));
  });

  // RP-initiated logout: end the SSO session, then return to the app.
  app.get('/signoff', (req, res, ctx) => {
    ssoSessions.delete(ctx.cookies[SSO_COOKIE]);
    res.clearCookie(SSO_COOKIE);
    const target = ctx.query.post_logout_redirect_uri;
    const allowed = Object.values(clients).some((c) => (c.postLogoutUris || []).includes(target));
    if (target && allowed) return res.redirect(target);
    res.html(shell('Signed out', '<div class="card narrow"><h1>You are signed out</h1></div>'));
  });

  // Password login (mock PingOne)
  app.post('/login', (req, res, ctx) => {
    const params = pick(ctx.body);
    const problem = checkAuthz(params);
    if (problem || method !== 'password') return errorPage(res, problem || 'password login disabled');
    const user = findByEmail(ctx.body.email);
    if (!user || !user.passwordHash || user.passwordHash !== hashPassword(ctx.body.password, user.salt)) {
      return res.html(signInPage(params, { error: 'Wrong email or password.', email: ctx.body.email }), 401);
    }
    onEvent('primary_login', { email: user.email });
    finish(res, params, user, ['pwd']);
  });

  // Email one-time code login (backup IdP)
  app.post('/otp/send', async (req, res, ctx) => {
    const params = pick(ctx.body);
    const problem = checkAuthz(params);
    if (problem || method !== 'otp') return errorPage(res, problem || 'otp login disabled');
    const email = String(ctx.body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.html(signInPage(params, { error: 'Enter a valid email.' }), 400);
    const user = findByEmail(email);
    // `silent` means: send nothing, but answer exactly as if a code was sent, so the page never
    // reveals which emails have accounts. resolveRecipient decides who is allowed to get a code.
    const recipient = !user && !allowSignup ? { silent: true, reason: 'unknown email' } : await resolveRecipient(email, user);
    if (recipient.error) {
      onEvent('otp_refused', { email, reason: recipient.reason || recipient.error });
      return res.html(signInPage(params, { error: recipient.error, email, refused: true }), 403);
    }
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    otps.set(email, { code, exp: Date.now() + 5 * 60 * 1000, attempts: 0, silent: !!recipient.silent, sentTo: { kind: recipient.silent ? 'generic' : recipient.kind, masked: recipient.masked } });
    if (recipient.silent) {
      onEvent('otp_refused', { email, reason: recipient.reason || 'not allowed' });
    } else {
      // Sent in the background so the response time doesn't reveal whether the email exists.
      sendEmail({ ...recipient, code, email, user })
        .then(() => onEvent('otp_sent', { email, to: recipient.masked, via: recipient.kind }))
        .catch((e) => {
          console.error(`[${name}] could not send code to ${recipient.to}: ${e.message}`);
          onEvent('otp_send_failed', { email, error: e.message.slice(0, 160) });
        });
    }
    res.html(signInPage(params, { step: 'code', email, sentTo: otps.get(email).sentTo }));
  });

  app.post('/otp/verify', (req, res, ctx) => {
    const params = pick(ctx.body);
    const problem = checkAuthz(params);
    if (problem || method !== 'otp') return errorPage(res, problem || 'otp login disabled');
    const email = String(ctx.body.email || '').trim().toLowerCase();
    const entry = otps.get(email);
    if (!entry || entry.exp < Date.now() || entry.attempts >= 5) {
      if (entry?.attempts >= 5) onEvent('otp_locked', { email });
      otps.delete(email);
      return res.html(signInPage(params, { error: 'Code expired. Request a new one.', email }), 400);
    }
    const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
    // A silent entry never matches: no code was sent, so no code can be right.
    if (entry.silent || !crypto.timingSafeEqual(digest(entry.code), digest(String(ctx.body.code || '').trim()))) {
      entry.attempts += 1;
      return res.html(signInPage(params, { step: 'code', email, sentTo: entry.sentTo, error: 'That code is not right.' }), 401);
    }
    otps.delete(email);
    let user = findByEmail(email);
    if (!user && !allowSignup) return res.html(signInPage(params, { error: 'Code expired. Request a new one.', email }), 400);
    if (user && !canAccess(user, params.client_id)) {
      onEvent('access_denied', { email, app: params.client_id, via: 'one-time code' });
      return res.html(signInPage(params, { email, denied: true }), 403);
    }
    if (!user) {
      // New customer during an outage: create locally, flag for sync to the primary later.
      user = { id: `lifeline-${crypto.randomUUID()}`, email, name: email.split('@')[0], pendingSync: true, createdAt: new Date().toISOString() };
      users.data.users[user.id] = user;
      users.save();
      onEvent('signup_pending', { email });
    }
    onEvent('continuity_login', { email });
    finish(res, params, user, ['otp']);
  });

  // ---------------- Tokens ----------------
  function clientAuth(req, body) {
    let id = body.client_id;
    let secret = body.client_secret;
    const h = req.headers.authorization || '';
    if (h.startsWith('Basic ')) {
      const [a, b] = Buffer.from(h.slice(6), 'base64').toString().split(':');
      id = decodeURIComponent(a);
      secret = decodeURIComponent(b || '');
    }
    const client = clients[id];
    if (!client || client.secret !== secret) return null;
    return id;
  }

  function issueTokens(sub, clientId, scope, nonce, amr) {
    const user = users.data.users[sub];
    if (!user) return null;
    const iat = now();
    const base = { iss: issuer, sub, iat, acr };
    const access_token = sign({ ...base, aud: clientId, exp: iat + accessTtlSec, scope, client_id: clientId, jti: rand(12) }, key);
    const id_token = sign({ ...base, aud: clientId, exp: iat + 3600, nonce, email: user.email, name: user.name, amr, ...extraClaims(user) }, key);
    const out = { access_token, id_token, token_type: 'Bearer', expires_in: accessTtlSec, scope };
    const rt = rand();
    refresh.set(rt, { sub, client_id: clientId, scope, amr, exp: Date.now() + refreshTtlSec * 1000 });
    out.refresh_token = rt;
    return out;
  }

  app.post('/token', (req, res, ctx) => {
    const b = ctx.body;
    const clientId = clientAuth(req, b);
    if (!clientId) return res.json({ error: 'invalid_client' }, 401);
    if (b.grant_type === 'authorization_code') {
      const grant = codes.get(b.code);
      codes.delete(b.code);
      if (!grant || grant.exp < now() || grant.client_id !== clientId || grant.redirect_uri !== b.redirect_uri) {
        return res.json({ error: 'invalid_grant' }, 400);
      }
      const t = issueTokens(grant.sub, clientId, grant.scope || 'openid', grant.nonce, grant.amr);
      return t ? res.json(t) : res.json({ error: 'invalid_grant' }, 400);
    }
    if (b.grant_type === 'refresh_token') {
      const r = refresh.get(b.refresh_token);
      if (!r || r.client_id !== clientId || r.exp < Date.now()) {
        refresh.delete(b.refresh_token);
        return res.json({ error: 'invalid_grant', error_description: 'refresh token invalid, expired or revoked' }, 400);
      }
      refresh.delete(b.refresh_token); // rotation
      const rUser = users.data.users[r.sub];
      if (!rUser || !canAccess(rUser, clientId)) {
        // Access removed while signed in (for example a group membership changed): end the session.
        onEvent('access_denied', { email: rUser?.email, app: clientId, via: 'token refresh' });
        return res.json({ error: 'invalid_grant', error_description: 'access to this app has been removed' }, 400);
      }
      const t = issueTokens(r.sub, clientId, r.scope, undefined, r.amr);
      return t ? res.json(t) : res.json({ error: 'invalid_grant' }, 400);
    }
    res.json({ error: 'unsupported_grant_type' }, 400);
  });

  app.get('/userinfo', (req, res) => {
    try {
      const claims = verify((req.headers.authorization || '').replace(/^Bearer /, ''), { keys: [key.publicJwk] }, { issuer });
      const u = users.data.users[claims.sub];
      if (!u) throw new Error('no user');
      res.json({ sub: u.id, email: u.email, name: u.name });
    } catch { res.json({ error: 'invalid_token' }, 401); }
  });

  app.post('/revoke', (req, res, ctx) => {
    if (!clientAuth(req, ctx.body)) return res.json({ error: 'invalid_client' }, 401);
    refresh.delete(ctx.body.token);
    res.json({});
  });

  // ---------------- Admin API (x-admin-key) ----------------
  function revokeUser(sub) {
    let n = 0;
    for (const [t, r] of refresh) if (r.sub === sub) { refresh.delete(t); n += 1; }
    for (const [sid, x] of ssoSessions) if (x.sub === sub) ssoSessions.delete(sid);
    return n;
  }
  app.before((req, res, ctx) => {
    if (ctx.path.startsWith('/admin') && !isAdmin(req)) { res.json({ error: 'forbidden' }, 403); return false; }
  });
  app.get('/admin/users', (req, res) => res.json({
    users: Object.values(users.data.users).map(({ id, email, name, pendingSync }) => ({ id, email, name, pendingSync: !!pendingSync })),
  }));
  // Upsert profiles (used by primary->backup sync and by failback reconciliation).
  app.post('/admin/users', (req, res, ctx) => {
    const list = Array.isArray(ctx.body.users) ? ctx.body.users : [];
    let added = 0;
    for (const u of list) {
      if (!u.id || !u.email) continue;
      // A directory-only placeholder for the same person is replaced by the real (synced) record.
      for (const other of Object.values(users.data.users)) {
        if (other.id !== u.id && other.id.startsWith('dir-') && other.email === u.email.toLowerCase()) delete users.data.users[other.id];
      }
      const existing = users.data.users[u.id];
      if (!existing) added += 1;
      users.data.users[u.id] = { ...existing, id: u.id, email: u.email.toLowerCase(), name: u.name || u.email, ...(u.password ? hashFields(u.password) : {}) };
    }
    users.save();
    res.json({ ok: true, received: list.length, added });
  });
  app.post('/admin/users/link', (req, res, ctx) => {
    // After failback a pending account is created in the primary. Record the mapping, clear the flag.
    const u = users.data.users[ctx.body.id];
    if (!u) return res.json({ error: 'not found' }, 404);
    u.pendingSync = false;
    u.primaryId = ctx.body.primaryId || u.id;
    users.save();
    res.json({ ok: true });
  });
  app.post('/admin/revoke-user', (req, res, ctx) => res.json({ revoked: revokeUser(ctx.body.sub) }));
  app.post('/admin/outage', (req, res, ctx) => { state.down = !!ctx.body.down; res.json({ down: state.down }); });

  return { app, users, state, revokeUser, key };
}

export function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 32).toString('hex');
}
export function hashFields(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, passwordHash: hashPassword(password, salt) };
}
