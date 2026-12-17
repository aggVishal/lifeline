// Loads and validates the backup directory: directory/backup-directory.js, or the file named by
// BACKUP_DIRECTORY_FILE (the automated tests use test/fixtures/backup-directory.js).
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const source = process.env.BACKUP_DIRECTORY_FILE
  ? pathToFileURL(path.resolve(process.env.BACKUP_DIRECTORY_FILE)).href
  : new URL('../directory/backup-directory.js', import.meta.url).href;
const { GROUPS, USERS, NO_BACKUP_EMAIL } = await import(source);
const { APPS } = await import('../config.js');

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function loadDirectory() {
  const problems = [];
  const groups = new Map();
  for (const g of GROUPS) {
    if (!g.id || groups.has(g.id)) problems.push(`group "${g.id}" is missing an id or is listed twice`);
    const apps = [...new Set(g.apps || [])];
    for (const a of apps) if (!APPS[a]) problems.push(`group "${g.id}": unknown app "${a}" (use ${Object.keys(APPS).join(', ')})`);
    groups.set(g.id, { ...g, apps });
  }
  const users = new Map();
  for (const u of USERS) {
    const email = String(u.email || '').toLowerCase();
    if (!EMAIL.test(email)) { problems.push(`user "${u.email}": sign-in email is not valid`); continue; }
    if (users.has(email)) problems.push(`user ${email} is listed twice`);
    if (u.backupEmail && !EMAIL.test(u.backupEmail)) problems.push(`user ${email}: backup email "${u.backupEmail}" is not valid`);
    if (u.backupEmail && u.backupEmail.toLowerCase() === email) problems.push(`user ${email}: backup email should differ from the sign-in email`);
    for (const g of u.groups || []) if (!groups.has(g)) problems.push(`user ${email}: unknown group "${g}"`);
    const userGroups = [...new Set(u.groups || [])];
    const apps = [...new Set(userGroups.flatMap((g) => groups.get(g)?.apps || []))];
    users.set(email, { email, name: u.name || email, backupEmail: u.backupEmail ? u.backupEmail.toLowerCase() : null, groups: userGroups, apps });
  }
  if (!['deny', 'primary'].includes(NO_BACKUP_EMAIL)) problems.push(`NO_BACKUP_EMAIL must be 'deny' or 'primary'`);
  // Can this customer sign in to this app? Only if one of their groups is linked to it.
  const canAccess = (email, appName) => !!users.get(String(email || '').toLowerCase())?.apps.includes(appName);
  return { groups, users, noBackupEmail: NO_BACKUP_EMAIL, problems, canAccess };
}

// "priya.sharma.backup@example.com" -> "pr•••••@e••••••.com"
export function maskEmail(email) {
  const [local, domain = ''] = String(email).split('@');
  const dot = domain.lastIndexOf('.');
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  const keep = local.length <= 2 ? 1 : 2;
  return `${local.slice(0, keep)}${'•'.repeat(Math.max(3, Math.min(6, local.length - keep)))}@${host.slice(0, 1)}${'•'.repeat(Math.max(3, Math.min(6, host.length - 1)))}${tld}`;
}
