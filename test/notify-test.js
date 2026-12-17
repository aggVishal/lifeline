// Tests the company-notification integration against a stand-in OIDC token endpoint and send API.
// Run: node test/notify-test.js
import http from 'node:http';

process.env.LIFELINE_IGNORE_DOTENV = '1'; // don't let a local .env change what is tested

const PORT = 4950;
const BASE = `http://localhost:${PORT}`;
const seen = { token: [], send: [] };
let failNextSend = 0;
let rejectToken = null;

const server = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const json = (st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.url === '/oidc/.well-known/openid-configuration') return json(200, { issuer: `${BASE}/oidc`, token_endpoint: `${BASE}/oidc/token` });
  if (req.url === '/oidc/token') {
    seen.token.push({ auth: req.headers.authorization, body: Object.fromEntries(new URLSearchParams(body)) });
    if (rejectToken) return json(401, { error: rejectToken });
    return json(200, { access_token: `tok-${seen.token.length}`, token_type: 'Bearer', expires_in: 3600 });
  }
  if (req.url === '/v1/notifications') {
    seen.send.push({ auth: req.headers.authorization, idem: req.headers['idempotency-key'], body: JSON.parse(body) });
    if (failNextSend) { const st = failNextSend; failNextSend = 0; return json(st, { error: 'temporary' }); }
    return json(202, { id: `msg-${seen.send.length}` });
  }
  json(404, {});
}).listen(PORT);

process.env.NOTIFY_SENDER_NAME = 'Acme account security';
process.env.NOTIFY_SENDER_EMAIL = 'security@acme.test';
const { createNotifier } = await import('../lib/notifier.js');
let passed = 0;
const check = (c, l) => { if (!c) throw new Error(`FAILED: ${l}`); passed += 1; console.log(`  \x1b[32m✓\x1b[0m ${l}`); };

const env = {
  NOTIFY_ISSUER: `${BASE}/oidc`, NOTIFY_CLIENT_ID: 'notify-client', NOTIFY_CLIENT_SECRET: 's3cret',
  NOTIFY_SCOPE: 'notifications:send', NOTIFY_SEND_URL: `${BASE}/v1/notifications`,
};
try {
  const n = createNotifier(env);
  check(n.mode === 'notify' && n.problems().length === 0, 'configured for the company notification API');
  const r1 = await n.sendCode({ to: 'priya.backup@acme.test', toName: 'Priya Sharma', code: '482913', signInEmail: 'priya@example.com' });
  const t = seen.token[0];
  check(t.auth === `Basic ${Buffer.from('notify-client:s3cret').toString('base64')}` && t.body.grant_type === 'client_credentials' && t.body.scope === 'notifications:send', 'gets a token with client credentials (found via OIDC discovery)');
  const s = seen.send[0];
  check(s.auth === 'Bearer tok-1', 'calls the send API with the bearer token');
  check(s.body.recipients[0].email === 'priya.backup@acme.test' && s.body.channel === 'email', 'sends to the backup email');
  check(s.body.sender.email === 'security@acme.test' && s.body.sender.name === 'Acme account security', 'uses the sender from the template settings');
  check(s.body.subject === '482913 is your sign-in code' && s.body.content.html.includes('482913') && s.body.content.text.includes('priya@example.com'), 'email has the code and says which account is signing in');
  check(s.idem && s.idem === s.body.reference && r1.id === 'msg-1', 'sets an idempotency key and returns the message ID');

  await n.sendCode({ to: 'a@acme.test', toName: 'A', code: '111111', signInEmail: 'a@example.com' });
  check(seen.token.length === 1, 'reuses the token for the next message');

  failNextSend = 401;
  await n.sendCode({ to: 'b@acme.test', toName: 'B', code: '222222', signInEmail: 'b@example.com' });
  check(seen.token.length === 2 && seen.send.at(-1).auth === 'Bearer tok-2', 'gets a fresh token and retries once after a 401');

  failNextSend = 503;
  const before = seen.send.length;
  await n.sendCode({ to: 'c@acme.test', toName: 'C', code: '333333', signInEmail: 'c@example.com' });
  check(seen.send.length === before + 2 && seen.send.at(-1).idem === seen.send.at(-2).idem, 'retries once after a 503 with the same idempotency key');

  const n2 = createNotifier({ ...env, NOTIFY_TEMPLATE_ID: 'signin-code-v1' });
  process.env.NOTIFY_TEMPLATE_ID = '';
  const tpl = await import('../notifications/sign-in-code.js');
  const req = tpl.buildNotificationRequest({ to: 'x@acme.test', toName: 'X', code: '999999', signInEmail: 'x@example.com', message: tpl.signInCodeMessage({ code: '999999', name: 'X', signInEmail: 'x@example.com' }), reference: 'r' });
  check(req.body.subject && !req.body.templateId, 'without a template ID, the full subject and email body are sent');
  void n2;

  rejectToken = 'invalid_client';
  const n3 = createNotifier(env);
  let err = '';
  try { await n3.sendCode({ to: 'd@acme.test', code: '1', signInEmail: 'd@example.com' }); } catch (e) { err = e.message; }
  check(/token request failed: HTTP 401 invalid_client/.test(err), 'a wrong client secret gives a clear error');
  rejectToken = null;

  const n4 = createNotifier({ NOTIFY_SEND_URL: `${BASE}/v1/notifications` });
  check(n4.problems().length === 2, 'missing credentials or issuer are reported at startup');

  const log = createNotifier({});
  await log.sendCode({ to: 'z@acme.test', toName: 'Z', code: '123456', signInEmail: 'z@example.com' });
  check(log.mode === 'log' && log.outbox[0].code === '123456', 'without NOTIFY_SEND_URL, codes are only logged (offline mode)');

  console.log(`\n\x1b[32mAll ${passed} notification checks passed.\x1b[0m`);
  server.close(); process.exit(0);
} catch (e) {
  console.error(`\n\x1b[31m${e.message}\x1b[0m`); server.close(); process.exit(1);
}
