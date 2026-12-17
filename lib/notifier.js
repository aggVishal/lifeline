// Sends Lifeline's one-time sign-in codes to customers' backup emails. Zero dependencies.
//
// How codes are delivered (MAIL_TRANSPORT, or picked automatically in this order):
//   smtp    when SMTP_HOST is set. Any mailbox or email service with SMTP access:
//             SMTP_HOST, SMTP_PORT (465 = TLS, 587 = STARTTLS), SMTP_USER, SMTP_PASS
//           e.g. Gmail: smtp.gmail.com, 465, your Gmail address, a 16-character app password.
//   notify  when NOTIFY_SEND_URL is set. An HTTP notification API protected by OIDC client credentials
//             (NOTIFY_ISSUER or NOTIFY_TOKEN_URL, NOTIFY_CLIENT_ID, NOTIFY_CLIENT_SECRET, NOTIFY_SCOPE).
//   log     otherwise. Nothing is sent: codes are printed in the terminal (tests and offline demos).
// The sender name/address and the email itself come from notifications/sign-in-code.js.
import crypto from 'node:crypto';
import { signInCodeMessage, buildNotificationRequest, SENDER, TEMPLATE_ID } from '../notifications/sign-in-code.js';
import { smtpSend } from './smtp.js';

export function createNotifier(env = process.env) {
  const mode = env.MAIL_TRANSPORT || (env.SMTP_HOST ? 'smtp' : env.NOTIFY_SEND_URL ? 'notify' : 'log');
  const smtp = {
    host: env.SMTP_HOST,
    port: +env.SMTP_PORT || 465,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
  };
  smtp.secure = env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : smtp.port === 465;
  const cfg = {
    issuer: env.NOTIFY_ISSUER?.replace(/\/$/, ''),
    tokenUrl: env.NOTIFY_TOKEN_URL,
    clientId: env.NOTIFY_CLIENT_ID,
    clientSecret: env.NOTIFY_CLIENT_SECRET,
    scope: env.NOTIFY_SCOPE,
    audience: env.NOTIFY_AUDIENCE,
    authMethod: env.NOTIFY_AUTH_METHOD || 'client_secret_basic',
    sendUrl: env.NOTIFY_SEND_URL,
    timeoutMs: +env.NOTIFY_TIMEOUT_MS || 10000,
  };
  const outbox = []; // log mode only
  let token = null;
  const fromHeader = () => `${SENDER.name.replace(/[<>"]/g, '')} <${SENDER.email}>`;

  function problems() {
    const p = [];
    if (mode === 'smtp') {
      if (!smtp.host) p.push('SMTP_HOST is not set');
      if (!smtp.user || !smtp.pass) p.push('SMTP_USER and SMTP_PASS are needed to log in to the mail server');
      if (SENDER.email === 'no-reply@example.com') p.push('set MAIL_FROM_EMAIL (usually the same as SMTP_USER)');
    }
    if (mode === 'notify') {
      if (!cfg.clientId || !cfg.clientSecret) p.push('NOTIFY_CLIENT_ID / NOTIFY_CLIENT_SECRET are not set');
      if (!cfg.issuer && !cfg.tokenUrl) p.push('set NOTIFY_ISSUER (or NOTIFY_TOKEN_URL)');
    }
    if (!['smtp', 'notify', 'log'].includes(mode)) p.push(`MAIL_TRANSPORT must be smtp, notify or log (got "${mode}")`);
    return p;
  }

  // ---------------- HTTP notification API (OIDC client credentials) ----------------
  async function tokenEndpoint() {
    if (cfg.tokenUrl) return cfg.tokenUrl;
    const r = await fetch(`${cfg.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(cfg.timeoutMs) });
    if (!r.ok) throw new Error(`notification OIDC discovery failed: HTTP ${r.status}`);
    const j = await r.json();
    if (!j.token_endpoint) throw new Error('notification OIDC discovery has no token_endpoint');
    cfg.tokenUrl = j.token_endpoint;
    return cfg.tokenUrl;
  }
  async function accessToken() {
    if (token && token.exp > Date.now() + 60000) return token.value;
    const params = { grant_type: 'client_credentials' };
    if (cfg.scope) params.scope = cfg.scope;
    if (cfg.audience) params.audience = cfg.audience;
    const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    if (cfg.authMethod === 'client_secret_post') Object.assign(params, { client_id: cfg.clientId, client_secret: cfg.clientSecret });
    else headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(cfg.clientId)}:${encodeURIComponent(cfg.clientSecret)}`).toString('base64')}`;
    const r = await fetch(await tokenEndpoint(), { method: 'POST', headers, body: new URLSearchParams(params).toString(), signal: AbortSignal.timeout(cfg.timeoutMs) });
    let j = {};
    try { j = await r.json(); } catch { /* non-JSON */ }
    if (!r.ok || !j.access_token) throw new Error(`notification token request failed: HTTP ${r.status} ${j.error || ''} ${j.error_description || ''}`.trim());
    token = { value: j.access_token, exp: Date.now() + (j.expires_in || 300) * 1000 };
    return token.value;
  }
  async function postNotify(req) {
    return fetch(cfg.sendUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${await accessToken()}`, ...req.headers },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
  }

  // ---------------- Send ----------------
  // Sends any message (used by the sign-in code and by `npm run mail:test`).
  async function send({ to, toName, subject, text, html, code, signInEmail }) {
    const reference = `signin-${crypto.randomUUID()}`;
    if (mode === 'log') {
      outbox.unshift({ to, toName, code, subject, at: new Date().toISOString(), reference });
      outbox.length = Math.min(outbox.length, 50);
      console.log(`[mail:log] ${subject} → ${to}${code ? ` (code ${code}${signInEmail ? ` for ${signInEmail}` : ''})` : ''}`);
      return { reference };
    }
    if (mode === 'smtp') {
      const attempt = () => smtpSend({ ...smtp, from: fromHeader(), replyTo: SENDER.replyTo, to, subject, text, html, timeoutMs: 15000 });
      try {
        return { reference, ...(await attempt()) };
      } catch (e) {
        if (/AUTH|RCPT|not set/.test(e.message)) throw e; // wrong password or bad address: retrying won't help
        await new Promise((ok) => setTimeout(ok, 800));
        return { reference, ...(await attempt()) }; // one retry for a dropped connection
      }
    }
    const req = buildNotificationRequest({ to, toName, code, signInEmail, message: { subject, text, html }, reference });
    let r = await postNotify(req);
    if (r.status === 401) { token = null; r = await postNotify(req); }
    if (r.status >= 500 || r.status === 429) { await new Promise((ok) => setTimeout(ok, 800)); r = await postNotify(req); }
    if (!r.ok) throw new Error(`notification API answered HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    let j = {};
    try { j = await r.json(); } catch { /* empty body is fine */ }
    return { reference, id: j.id || j.messageId || null };
  }

  async function sendCode({ to, toName, code, signInEmail }) {
    const message = signInCodeMessage({ code, name: toName, signInEmail });
    return send({ to, toName, code, signInEmail, ...message });
  }

  return {
    mode, outbox, send, sendCode, problems,
    describe: () => (mode === 'smtp' ? `SMTP ${smtp.host}:${smtp.port}${smtp.secure ? ' (TLS)' : ' (STARTTLS)'} from ${fromHeader()}`
      : mode === 'notify' ? `notification API ${new URL(cfg.sendUrl).host} from ${fromHeader()}${TEMPLATE_ID ? ` (template ${TEMPLATE_ID})` : ''}`
        : 'log only: codes are printed in the terminal (set SMTP_HOST to send real emails)'),
  };
}
