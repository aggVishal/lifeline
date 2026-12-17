// Lifeline's backup IdP. Takes over sign-in when the primary (PingOne) is down.
// - Knows every customer in the backup directory (directory/backup-directory.js), with their groups
//   and backup email, plus the customer IDs synced from PingOne.
// - Signs people in with a one-time code sent to their BACKUP email by SMTP (lib/notifier.js),
//   never through anything that depends on PingOne.
// - Only customers in the backup directory can sign in; any other email gets no code at all.
// - Every token it issues is marked low assurance (acr = "continuity") and carries a `groups` claim.
import crypto from 'node:crypto';
import path from 'node:path';
import { createIdp } from '../lib/oidc-idp.js';
import { page, esc } from '../lib/ui.js';
import { fetchT, jsonReq } from '../lib/http.js';
import { loadDirectory, maskEmail } from '../lib/directory.js';
import { createNotifier } from '../lib/notifier.js';
import { createBackupLoginPage } from './backup-login-page.js';
import { PORTS, URLS, DATA_DIR, TIMING, BACKUP, APPS, localClients } from '../config.js';

// ---------------- Backup directory ----------------
const dir = loadDirectory();
if (dir.problems.length) {
  console.error('[backup-idp] directory/backup-directory.js has problems:');
  dir.problems.forEach((p) => console.error(`  - ${p}`));
  process.exit(1);
}
const dirUser = (email) => dir.users.get(String(email || '').toLowerCase());
// Backup client ID -> app name (store, bank, support, tickets)
const appByClient = Object.fromEntries(Object.keys(APPS).map((a) => [BACKUP.clients[a].id, a]));

// ---------------- Notifications ----------------
const notifier = createNotifier();
for (const p of notifier.problems()) console.warn(`[backup-idp] notification setup: ${p}`);

function report(type, detail) {
  // Print every sign-in code decision in the terminal, so delivery problems are easy to spot.
  const d = detail || {};
  if (type === 'otp_sent') console.log(`[backup-idp] ✓ code for ${d.email} sent to ${d.to} (${notifier.mode})`);
  if (type === 'otp_refused') console.log(`[backup-idp] – no code for ${d.email}: ${d.reason}. Customers must enter the email they sign in with (as listed in the backup directory).`);
  if (type === 'otp_send_failed') console.error(`[backup-idp] ✗ code for ${d.email} could not be sent: ${d.error}`);
  fetchT(`${URLS.cp}/api/events`, jsonReq({ source: 'backup-idp', type, detail }), 1500).catch(() => {});
}

// Who gets the one-time code for this sign-in attempt. Only customers in the backup directory
// ever get one, and only at the backup email on file. Everyone else gets nothing (silently, so the
// page looks the same and doesn't reveal which emails have accounts).
function resolveRecipient(email) {
  const d = dirUser(email);
  if (!d) return { silent: true, reason: 'not in the backup directory' };
  if (d.backupEmail) return { to: d.backupEmail, toName: d.name, masked: maskEmail(d.backupEmail), kind: 'backup' };
  if (dir.noBackupEmail === 'primary') return { to: d.email, toName: d.name, masked: maskEmail(d.email), kind: 'primary' };
  return { silent: true, reason: 'no backup email on file' };
}

const idp = createIdp({
  name: 'backup-idp',
  label: 'Secure sign-in',
  tag: '',
  accent: '#9a5b00',
  issuer: URLS.backup,
  keyFile: path.join(DATA_DIR, 'backup-key.json'),
  usersFile: path.join(DATA_DIR, 'backup-users.json'),
  clients: localClients(BACKUP.clients),
  method: 'otp',
  acr: 'continuity',
  accessTtlSec: TIMING.accessTtlSec,
  refreshTtlSec: TIMING.backupRefreshTtlSec,
  allowSignup: false, // only customers in the backup directory can sign in during an outage
  resolveRecipient,
  sendEmail: ({ to, toName, code, email }) => notifier.sendCode({ to, toName, code, signInEmail: email }),
  extraClaims: (user) => ({ groups: dirUser(user.email)?.groups || [] }),
  // App access from the backup directory: one of the user's groups must be linked to the app.
  canAccess: (user, clientId) => dir.canAccess(user.email, appByClient[clientId]),
  onEvent: report,
  // Customer-facing sign-in page; names the app the customer is signing in to.
  renderLogin: createBackupLoginPage({ appLabels: Object.fromEntries(Object.values(APPS).map((a) => [BACKUP.clients[a.name].id, a.label])) }),
});

// Make sure everyone in the directory can sign in, even before the first sync from PingOne.
// These placeholders are replaced by the real PingOne record (same email) when sync runs.
function seedDirectory() {
  const byEmail = new Map(Object.values(idp.users.data.users).map((u) => [u.email, u]));
  let added = 0;
  for (const d of dir.users.values()) {
    if (byEmail.has(d.email)) continue;
    const id = `dir-${crypto.createHash('sha256').update(d.email).digest('hex').slice(0, 16)}`;
    idp.users.data.users[id] = { id, email: d.email, name: d.name, createdAt: new Date().toISOString() };
    added += 1;
  }
  if (added) idp.users.save();
}
seedDirectory();

// ---------------- Admin views ----------------
idp.app.get('/admin/directory', (req, res) => {
  const known = Object.values(idp.users.data.users);
  const users = known.map((u) => {
    const d = dirUser(u.email);
    return {
      email: u.email,
      name: d?.name || u.name,
      backupEmail: d?.backupEmail ? maskEmail(d.backupEmail) : null,
      groups: d?.groups || [],
      apps: d?.apps || [],
      status: u.pendingSync ? 'signed up during outage' : u.id.startsWith('dir-') ? 'directory only (not yet synced)' : 'synced from primary',
      inDirectory: !!d,
    };
  }).sort((a, b) => Number(b.inDirectory) - Number(a.inDirectory) || a.email.localeCompare(b.email));
  res.json({
    notifications: { mode: notifier.mode, describe: notifier.describe() },
    noBackupEmail: dir.noBackupEmail,
    apps: Object.fromEntries(Object.values(APPS).map((a) => [a.name, a.label])),
    groups: [...dir.groups.values()].map((g) => ({ ...g, members: [...dir.users.values()].filter((u) => u.groups.includes(g.id)).length })),
    users,
  });
});
idp.app.get('/admin/pending', (req, res) => res.json({
  users: Object.values(idp.users.data.users).filter((u) => u.pendingSync).map(({ id, email, name }) => ({ id, email, name })),
}));

// Log mode only: codes are kept in memory for tests and offline demos.
idp.app.get('/admin/outbox', (req, res) => res.json({ outbox: notifier.outbox }));
idp.app.get('/outbox', (req, res) => {
  if (notifier.mode !== 'log') {
    return res.html(page('Sign-in codes', '<div class="card narrow"><h1>Codes are sent by email</h1><p class="muted">One-time codes go to each customer’s backup email.</p></div>', { brand: 'Secure sign-in' }));
  }
  const rows = notifier.outbox.map((m) => `<tr><td>${esc(m.at.slice(11, 19))}</td><td>${esc(m.to)}</td><td><b>${esc(m.code)}</b></td></tr>`).join('');
  res.html(page('Offline code log', `<div class="card"><h1>Offline code log</h1>
    <p class="muted small">No mail server is configured (SMTP_HOST), so codes are shown here instead of being emailed. Refreshes every 2 seconds.</p>
    <table><tr><th>Time</th><th>Backup email</th><th>Code</th></tr>${rows || '<tr><td colspan="3" class="muted">No codes yet</td></tr>'}</table></div>
    <script>setTimeout(()=>location.reload(),2000)</script>`, { brand: 'Secure sign-in', tag: 'offline code log' }));
});

await idp.app.listen(PORTS.backup);
console.log(`[backup-idp] listening on ${URLS.backup}`);
console.log(`[backup-idp] backup directory: ${dir.users.size} users, ${dir.groups.size} groups`);
console.log(`[backup-idp] sign-in codes: ${notifier.describe()}`);
if (notifier.mode !== 'log' && [...dir.users.values()].some((u) => u.backupEmail?.endsWith('@example.com'))) {
  console.warn('[backup-idp] some backup emails are still @example.com placeholders: edit directory/backup-directory.js');
}
