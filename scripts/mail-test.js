// npm run mail:test -- you@example.com     send one sample sign-in code email to that address
// npm run mail:test -- --directory         send a sample to every backup email in the backup directory
// Uses the same settings as the backup sign-in service (.env), so if this works, outage codes will too.
import '../lib/env.js';
import { createNotifier } from '../lib/notifier.js';
import { loadDirectory } from '../lib/directory.js';
import { signInCodeMessage } from '../notifications/sign-in-code.js';

const ok = (s) => console.log(`\x1b[32m✓\x1b[0m ${s}`);
const bad = (s) => console.log(`\x1b[31m✗\x1b[0m ${s}`);
const dim = (s) => console.log(`\x1b[2m  ${s}\x1b[0m`);

const n = createNotifier();
console.log(`\nSending with: ${n.describe()}\n`);
const problems = n.problems();
if (problems.length) { problems.forEach((p) => bad(p)); dim('Fill these in .env, then run this again.'); process.exit(1); }
if (n.mode === 'log') { bad('No mail server configured, so nothing would be sent.'); dim('Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM_EMAIL in .env.'); process.exit(1); }

const arg = process.argv[2];
let targets;
if (arg === '--directory') {
  const dir = loadDirectory();
  targets = [...dir.users.values()].filter((u) => u.backupEmail).map((u) => ({ to: u.backupEmail, name: u.name, signIn: u.email }));
  const placeholders = targets.filter((t) => t.to.endsWith('@example.com'));
  if (placeholders.length) { bad(`${placeholders.length} backup email(s) are still @example.com placeholders`); dim('Edit directory/backup-directory.js first.'); process.exit(1); }
} else if (arg && arg.includes('@')) {
  targets = [{ to: arg, name: 'there', signIn: arg }];
} else {
  console.log('Usage: npm run mail:test -- you@example.com   or   npm run mail:test -- --directory');
  process.exit(1);
}

function hint(msg) {
  if (/535|534|AUTH/.test(msg)) return 'The mail server rejected the login. For Gmail, SMTP_PASS must be a 16-character app password (not your normal password), and 2-Step Verification must be on.';
  if (/ENOTFOUND|getaddrinfo/.test(msg)) return 'SMTP_HOST could not be found. Check the spelling.';
  if (/ECONNREFUSED|ETIMEDOUT|timed out/.test(msg)) return 'Could not reach the mail server. Check SMTP_PORT (465 or 587), and that your network or VPN allows outgoing mail.';
  if (/wrong version number|EPROTO/.test(msg)) return 'TLS mismatch: use port 465 with TLS, or port 587 (STARTTLS).';
  if (/RCPT/.test(msg)) return 'The server refused the recipient address.';
  if (/MAIL FROM|5\.7\.1|sender/i.test(msg)) return 'The server refused the sender. MAIL_FROM_EMAIL must be your SMTP mailbox or an alias it may send as.';
  return '';
}

let failed = 0;
for (const t of targets) {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const m = signInCodeMessage({ code, name: t.name, signInEmail: t.signIn });
  try {
    const r = await n.send({ to: t.to, toName: t.name, code, signInEmail: t.signIn, subject: `[Test] ${m.subject}`, text: m.text, html: m.html });
    ok(`Sent to ${t.to}${r.id ? ` (${r.id.slice(0, 60)})` : ''}`);
  } catch (e) {
    failed += 1;
    bad(`${t.to}: ${e.message}`);
    const h = hint(e.message);
    if (h) dim(h);
  }
}
console.log(failed ? `\n${failed} failed.` : '\nDone. Check the inbox (and the spam folder the first time).');
process.exit(failed ? 1 : 0);
