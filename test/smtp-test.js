// Tests the SMTP sender against a stand-in mail server: plain, STARTTLS (587) and TLS (465), with
// AUTH PLAIN and AUTH LOGIN, and checks the email that arrives. Run: node test/smtp-test.js
// TLS cases use a throwaway self-signed certificate made with openssl (skipped if openssl is missing).
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

process.env.LIFELINE_IGNORE_DOTENV = '1';
const { smtpSend } = await import('../lib/smtp.js');
const { createNotifier } = await import('../lib/notifier.js');

let passed = 0;
const check = (c, l) => { if (!c) throw new Error(`FAILED: ${l}`); passed += 1; console.log(`  \x1b[32m✓\x1b[0m ${l}`); };

// Self-signed certificate for the TLS cases
let cert = null;
try {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smtp-test-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k.pem`, '-out', `${dir}/c.pem`, '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  cert = { key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) };
} catch { /* no openssl */ }

// A small SMTP server. mode: 'plain' | 'starttls' | 'tls'; auth: 'PLAIN' | 'LOGIN'
function fakeServer({ port, mode, auth = 'PLAIN', user = 'me@test.local', pass = 'app-pass' }) {
  const got = [];
  const handle = (sock) => {
    let s = sock, buf = '', state = 'cmd', msg = { rcpt: [] }, loginStep = 0, loginUser = '';
    const say = (l) => s.write(`${l}\r\n`);
    const caps = () => ['250-test.local', ...(mode === 'starttls' && !(s instanceof tls.TLSSocket) ? ['250-STARTTLS'] : []), `250-AUTH ${auth}`, '250 8BITMIME'];
    const onLine = (line) => {
      if (state === 'data') {
        if (line === '.') { state = 'cmd'; got.push(msg); msg = { rcpt: [] }; return say('250 2.0.0 OK queued as TEST123'); }
        msg.data = (msg.data || '') + line + '\r\n';
        return;
      }
      if (loginStep === 1) { loginUser = Buffer.from(line, 'base64').toString(); loginStep = 2; return say('334 UGFzc3dvcmQ6'); }
      if (loginStep === 2) { loginStep = 0; const p = Buffer.from(line, 'base64').toString(); msg.auth = 'LOGIN'; return say(loginUser === user && p === pass ? '235 ok' : '535 5.7.8 Username and Password not accepted'); }
      const [verb] = line.split(' ');
      switch (verb.toUpperCase()) {
        case 'EHLO': return s.write(`${caps().join('\r\n')}\r\n`);
        case 'STARTTLS':
          say('220 go ahead');
          s.removeAllListeners('data');
          s = new tls.TLSSocket(s, { isServer: true, ...cert });
          s.on('data', onData);
          return;
        case 'AUTH': {
          const [, kind, payload] = line.split(' ');
          if (kind === 'LOGIN') { loginStep = 1; return say('334 VXNlcm5hbWU6'); }
          const [, u, p] = Buffer.from(payload, 'base64').toString().split('\u0000');
          msg.auth = 'PLAIN';
          return say(u === user && p === pass ? '235 2.7.0 Accepted' : '535 5.7.8 Username and Password not accepted');
        }
        case 'MAIL': msg.from = line; return say('250 ok');
        case 'RCPT': msg.rcpt.push(line); return say('250 ok');
        case 'DATA': state = 'data'; return say('354 go');
        case 'QUIT': say('221 bye'); return s.end();
        default: return say('502 not implemented');
      }
    };
    const onData = (d) => { buf += d.toString(); let i; while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); onLine(l); } };
    s.on('data', onData);
    s.on('error', () => {});
    s.write('220 test.local ESMTP ready\r\n');
  };
  const server = mode === 'tls' ? tls.createServer(cert, handle) : net.createServer(handle);
  return new Promise((ok) => server.listen(port, () => ok({ server, got })));
}

const decodeBody = (data) => {
  const parts = data.split(/--ll-[0-9a-f]+/).filter((p) => p.includes('base64'));
  return parts.map((p) => Buffer.from(p.split('\r\n\r\n')[1].replace(/\s+/g, ''), 'base64').toString('utf8'));
};
const trust = cert ? { ca: cert.cert, servername: 'localhost' } : {};

try {
  console.log('SMTP sender');
  // 1. Plain + AUTH PLAIN, full message check
  const a = await fakeServer({ port: 2601, mode: 'plain' });
  const res = await smtpSend({ host: 'localhost', port: 2601, secure: false, user: 'me@test.local', pass: 'app-pass',
    from: 'Account security <me@test.local>', to: 'priya.backup@test.local', subject: '482913 is your sign-in code', text: 'Your code is 482913', html: '<b>482913</b>' });
  const m = a.got[0];
  check(m.auth === 'PLAIN' && /MAIL FROM:<me@test.local>/.test(m.from) && /RCPT TO:<priya.backup@test.local>/.test(m.rcpt[0]), 'logs in and sends from the mailbox to the backup email');
  check(/Subject: 482913 is your sign-in code/.test(m.data) && /From: Account security <me@test.local>/.test(m.data), 'subject and sender name are set');
  const [txt, html] = decodeBody(m.data);
  check(txt.includes('482913') && html.includes('<b>482913</b>'), 'plain-text and HTML parts both carry the code');
  check(/TEST123/.test(res.id), 'returns the server’s message ID');
  a.server.close();

  // 2. Wrong password gives a clear error
  const b = await fakeServer({ port: 2602, mode: 'plain' });
  let err = '';
  try { await smtpSend({ host: 'localhost', port: 2602, secure: false, user: 'me@test.local', pass: 'wrong', from: 'me@test.local', to: 'x@test.local', subject: 's', text: 't' }); } catch (e) { err = e.message; }
  check(/AUTH .*failed: 535/.test(err) && /app password/.test(err), 'a wrong password gives a clear error mentioning app passwords');
  b.server.close();

  // 3. AUTH LOGIN only
  const c = await fakeServer({ port: 2603, mode: 'plain', auth: 'LOGIN' });
  await smtpSend({ host: 'localhost', port: 2603, secure: false, user: 'me@test.local', pass: 'app-pass', from: 'me@test.local', to: 'x@test.local', subject: 's', text: 't' });
  check(c.got[0]?.auth === 'LOGIN', 'falls back to AUTH LOGIN when the server only offers that');
  c.server.close();

  if (cert) {
    // 4. Port 587 style: STARTTLS upgrade
    const d = await fakeServer({ port: 2604, mode: 'starttls' });
    await smtpSend({ host: 'localhost', port: 2604, secure: false, user: 'me@test.local', pass: 'app-pass', from: 'me@test.local', to: 'x@test.local', subject: 's', text: 't', tlsOptions: trust });
    check(d.got.length === 1, 'upgrades to TLS with STARTTLS before logging in (port 587 style)');
    d.server.close();
    // 5. Port 465 style: TLS from the start
    const e = await fakeServer({ port: 2605, mode: 'tls' });
    await smtpSend({ host: 'localhost', port: 2605, secure: true, user: 'me@test.local', pass: 'app-pass', from: 'me@test.local', to: 'x@test.local', subject: 's', text: 't', tlsOptions: trust });
    check(e.got.length === 1, 'uses TLS from the first byte (port 465 style)');
    e.server.close();
    // 6. Untrusted certificate is refused (no silent downgrade)
    const f = await fakeServer({ port: 2606, mode: 'tls' });
    let terr = '';
    try { await smtpSend({ host: 'localhost', port: 2606, secure: true, user: 'u', pass: 'p', from: 'me@test.local', to: 'x@test.local', subject: 's', text: 't' }); } catch (x) { terr = x.message; }
    check(/self.signed|certificate/i.test(terr), 'refuses a mail server with an untrusted certificate');
    f.server.close();
  } else {
    console.log('  (TLS cases skipped: openssl not found)');
  }

  // 7. Through the notifier, with .env-style settings
  console.log('\nSign-in code email through the notifier');
  const g = await fakeServer({ port: 2607, mode: 'plain' });
  process.env.MAIL_FROM_NAME = 'Acme account security';
  const n = createNotifier({ SMTP_HOST: 'localhost', SMTP_PORT: '2607', SMTP_SECURE: 'false', SMTP_USER: 'me@test.local', SMTP_PASS: 'app-pass' });
  check(n.mode === 'smtp', 'SMTP_HOST selects SMTP delivery');
  await n.sendCode({ to: 'meera.backup@test.local', toName: 'Meera Iyer', code: '550913', signInEmail: 'meera@example.com' });
  const gm = g.got[0];
  const [t2] = decodeBody(gm.data);
  check(/RCPT TO:<meera.backup@test.local>/.test(gm.rcpt[0]) && t2.includes('550913') && t2.includes('meera@example.com') && t2.includes('Hi Meera'), 'the sign-in code email goes to the backup email with the code and account');
  g.server.close();
  check(createNotifier({ SMTP_HOST: 'smtp.gmail.com' }).problems().some((p) => /SMTP_USER and SMTP_PASS/.test(p)), 'missing SMTP login is reported at startup');

  console.log(`\n\x1b[32mAll ${passed} SMTP checks passed.\x1b[0m`);
  process.exit(0);
} catch (e) {
  console.error(`\n\x1b[31m${e.message}\x1b[0m`);
  process.exit(1);
}
