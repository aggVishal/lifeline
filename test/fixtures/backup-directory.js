// Backup directory used by the automated tests (npm test), so they never depend on your real
// directory/backup-directory.js. Do not put real addresses here.

export const GROUPS = [
  { id: 'saffron-shoppers', name: 'Saffron Market shoppers', apps: ['store'] },
  { id: 'kestrel-account-holders', name: 'Kestrel Bank account holders', apps: ['bank'] },
  { id: 'nimbus-subscribers', name: 'Nimbus Fibre subscribers', apps: ['support'] },
  { id: 'all-apps', name: 'Full access (demo)', apps: ['store', 'bank', 'support'] },
];

export const USERS = [
  {
    email: 'priya@example.com',
    name: 'Priya Sharma',
    backupEmail: 'priya.sharma.backup@example.com',
    groups: ['all-apps'],
  },
  {
    email: 'arjun@example.com',
    name: 'Arjun Mehta',
    backupEmail: 'arjun.mehta.backup@example.com',
    groups: ['kestrel-account-holders', 'nimbus-subscribers'],
  },
  {
    email: 'meera@example.com',
    name: 'Meera Iyer',
    backupEmail: 'meera.iyer.backup@example.com',
    groups: ['saffron-shoppers', 'kestrel-account-holders', 'nimbus-subscribers'],
  },
];

// What to do when someone signs in during an outage and has no backup email on file:
//   'deny'    send nothing (safest)
//   'primary' send the code to their sign-in email instead
export const NO_BACKUP_EMAIL = 'deny';
