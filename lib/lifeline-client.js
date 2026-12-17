// Lifeline app SDK: the part every customer-facing app embeds.
//  - trusts BOTH issuers (primary + backup) and caches their signing keys on disk,
//    so tokens can be checked even if the app restarts mid-outage
//  - refreshes tokens, and when the IdP is unreachable keeps the session alive (grace mode)
//  - tells "IdP is down" (keep the user in) apart from "token revoked" (log the user out)
//  - marks backup-IdP sessions as low assurance so the app can limit risky actions
import crypto from 'node:crypto';
import path from 'node:path';
import { fetchT, form, jsonReq } from './http.js';
import { verify } from './jwt.js';
import { JsonStore } from './store.js';

export function createLifelineClient({ clientName, redirectUri, controlPlaneUrl, idps, dataDir, graceMs, retryEveryMs = 10000 }) {
  const jwksCache = new JsonStore(path.join(dataDir, `${clientName}-jwks-cache.json`), {});
  const sessions = new Map();

  const report = (type, detail = {}) =>
    fetchT(`${controlPlaneUrl}/api/events`, jsonReq({ source: clientName, type, detail }), 1500).catch(() => {});

  // ---------- Signing keys: fetch, cache in memory + disk, fall back to cache when offline ----------
  async function jwksFor(name, force = false) {
    const cached = jwksCache.data[name];
    if (!force && cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.jwks;
    try {
      const r = await fetchT(idps[name].jwksUrl, {}, 3000);
      if (!r.ok) throw new Error(`JWKS HTTP ${r.status}`);
      const jwks = await r.json();
      jwksCache.data[name] = { at: Date.now(), jwks };
      jwksCache.save();
      return jwks;
    } catch (e) {
      if (cached) return cached.jwks; // stale is fine: keys rotate rarely, outages don't wait
      throw e;
    }
  }

  async function verifyToken(name, token, extra = {}) {
    const opts = { issuer: idps[name].issuer, audience: idps[name].client.id, ...extra };
    try {
      return verify(token, await jwksFor(name), opts);
    } catch (e) {
      if (!/signing key not found/.test(e.message)) throw e;
      return verify(token, await jwksFor(name, true), opts); // key rotated: refetch once
    }
  }

  // ---------- Token endpoint ----------
  async function tokenCall(name, params) {
    const c = idps[name].client;
    const req = form(params);
    req.headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(c.id)}:${encodeURIComponent(c.secret)}`).toString('base64')}`;
    const r = await fetchT(idps[name].tokenUrl, req, 4000); // throws on network failure / timeout
    let json = {};
    try { json = await r.json(); } catch { /* non-JSON error body */ }
    return { status: r.status, ok: r.ok, json };
  }

  // ---------- Login ----------
  function startLogin({ prompt } = {}) {
    const state = crypto.randomBytes(16).toString('base64url');
    const nonce = crypto.randomBytes(16).toString('base64url');
    const u = new URL(`${controlPlaneUrl}/route/login`);
    u.search = new URLSearchParams({ client: clientName, redirect_uri: redirectUri, state, nonce, ...(prompt ? { prompt } : {}) }).toString();
    return { url: u.toString(), cookie: `${state}.${nonce}` };
  }

  async function finishLogin(query, loginCookie) {
    const [idpName, state] = String(query.state || '').split('.');
    const [expectedState, nonce] = String(loginCookie || '').split('.');
    if (!idps[idpName]) throw new Error('unknown identity provider in state');
    if (!state || state !== expectedState) throw new Error('state mismatch (possible CSRF); please try again');
    if (query.error) throw new Error(`${query.error}: ${query.error_description || ''}`);
    const r = await tokenCall(idpName, { grant_type: 'authorization_code', code: query.code, redirect_uri: redirectUri });
    if (!r.ok) throw new Error(`token exchange failed (${r.status} ${r.json.error || ''})`);
    const claims = await verifyToken(idpName, r.json.id_token, { nonce });
    const s = {
      id: crypto.randomBytes(24).toString('base64url'),
      sub: claims.sub,
      email: claims.email,
      name: claims.name || claims.email,
      groups: Array.isArray(claims.groups) ? claims.groups : [],
      idp: idpName,
      lowAssurance: !!idps[idpName].lowAssurance,
      accessToken: r.json.access_token,
      accessExp: Date.now() + (r.json.expires_in || 60) * 1000,
      refreshToken: r.json.refresh_token,
      idToken: r.json.id_token,
      createdAt: Date.now(),
      graceSince: null,
      nextRetryAt: 0,
    };
    sessions.set(s.id, s);
    report('login', { email: s.email, idp: idpName });
    return s;
  }

  // ---------- Keep the session fresh, or alive ----------
  async function refreshOnce(s) {
    try {
      const r = await tokenCall(s.idp, { grant_type: 'refresh_token', refresh_token: s.refreshToken });
      if (r.ok) {
        try {
          // Verify what the IdP returned. The ID token is addressed to this app; an access token may be
          // addressed to another API (PingOne's are), so for it only the signature and issuer are checked.
          if (r.json.id_token) {
            const claims = await verifyToken(s.idp, r.json.id_token, { ignoreExpiry: false });
            if (claims.sub !== s.sub) throw new Error('refresh returned a different user');
            s.idToken = r.json.id_token;
          } else {
            await verifyToken(s.idp, r.json.access_token, { audience: undefined });
          }
        } catch (e) {
          report('token_invalid', { email: s.email, error: e.message });
          sessions.delete(s.id);
          return 'revoked';
        }
        s.accessToken = r.json.access_token;
        s.accessExp = Date.now() + (r.json.expires_in || 60) * 1000;
        if (r.json.refresh_token) s.refreshToken = r.json.refresh_token;
        if (s.graceSince) {
          report('grace_recovered', { email: s.email, keptAliveSec: Math.round((Date.now() - s.graceSince) / 1000) });
          s.graceSince = null;
        }
        return 'active';
      }
      if (r.status === 400 || r.status === 401) {
        // The IdP answered and said no: revoked, expired or disabled. Never paper over this.
        report('session_revoked', { email: s.email, reason: r.json.error || r.status });
        sessions.delete(s.id);
        return 'revoked';
      }
      return keepAlive(s, `token endpoint HTTP ${r.status}`);
    } catch (e) {
      return keepAlive(s, e.name === 'TimeoutError' ? 'timeout' : e.message);
    }
  }

  function keepAlive(s, reason) {
    if (!s.graceSince) {
      s.graceSince = Date.now();
      report('grace_started', { email: s.email, idp: s.idp, reason });
    }
    if (Date.now() - s.graceSince > graceMs) {
      report('grace_expired', { email: s.email });
      sessions.delete(s.id);
      return 'expired';
    }
    s.nextRetryAt = Date.now() + retryEveryMs;
    return 'grace';
  }

  // Returns { session, status } where status is active | grace | none | revoked | expired
  async function getSession(sid) {
    const s = sid && sessions.get(sid);
    if (!s) return { session: null, status: 'none' };
    if (Date.now() < s.accessExp - 5000) return { session: s, status: 'active' };
    if (s.graceSince && Date.now() < s.nextRetryAt) return { session: s, status: 'grace' }; // don't hammer a dead IdP
    s.refreshing ||= refreshOnce(s).finally(() => { s.refreshing = null; }); // one refresh at a time (rotation-safe)
    const status = await s.refreshing;
    return { session: sessions.has(s.id) ? s : null, status };
  }

  // Ends the app session, revokes its refresh token, and returns the IdP sign-off URL that ends
  // the single sign-on session too (or null if the IdP is down / has no sign-off endpoint).
  async function logout(sid, postLogoutUri) {
    const s = sessions.get(sid);
    if (!s) return null;
    sessions.delete(sid);
    const idp = idps[s.idp];
    const c = idp.client;
    const req = form({ token: s.refreshToken, token_type_hint: 'refresh_token' });
    req.headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(c.id)}:${encodeURIComponent(c.secret)}`).toString('base64')}`;
    fetchT(idp.tokenUrl.replace(/\/token$/, '/revoke'), req, 2000).catch(() => {});
    if (!idp.signoffUrl || (s.idp === 'primary' && (await controlPlaneMode()) === 'OUTAGE')) return null;
    const u = new URL(idp.signoffUrl);
    u.search = new URLSearchParams({ id_token_hint: s.idToken || '', post_logout_redirect_uri: postLogoutUri }).toString();
    return u.toString();
  }

  // Tell the control plane which customers this app is serving (feeds the dashboard monitor).
  const heartbeat = () => {
    // Kept-alive sessions retry the IdP in the background, so they recover without waiting for a click.
    for (const s of sessions.values()) if (s.graceSince && Date.now() >= s.nextRetryAt) getSession(s.id).catch(() => {});
    const active = new Set(), grace = new Set(), low = new Set();
    for (const s of sessions.values()) {
      (s.graceSince ? grace : active).add(s.sub);
      if (s.lowAssurance) low.add(s.sub);
    }
    fetchT(`${controlPlaneUrl}/api/apps/heartbeat`, jsonReq({ source: clientName, active: [...active], grace: [...grace], low: [...low] }), 1500).catch(() => {});
  };
  setInterval(heartbeat, 2000).unref();

  let modeCache = { at: 0, mode: 'UNKNOWN' };
  async function controlPlaneMode() {
    if (Date.now() - modeCache.at < 1000) return modeCache.mode;
    try {
      const r = await fetchT(`${controlPlaneUrl}/api/mode`, {}, 800);
      modeCache = { at: Date.now(), mode: (await r.json()).mode };
    } catch { modeCache = { at: Date.now(), mode: 'UNKNOWN' }; }
    return modeCache.mode;
  }

  return { startLogin, finishLogin, getSession, logout, controlPlaneMode, report, sessions };
}
