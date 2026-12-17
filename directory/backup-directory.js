// Lifeline backup directory (prototype).
//
// The customers, groups and app access the backup sign-in service uses while PingOne is down.
// Kept in code for the prototype; in production this would be a replicated database.
//
// GROUPS  each group lists the apps (by name) its members may sign in to:
//           store = Saffron Market, bank = Kestrel Bank, support = Nimbus Fibre
// USERS   - `email`: what the customer signs in with (same as their PingOne username/email)
//         - `backupEmail`: where the one-time sign-in code is sent during a PingOne outage
//         - `groups`: group IDs from GROUPS. They decide which apps the customer can use, and are
//           added to the backup ID token as a `groups` claim.
//
// A customer can only sign in to an app if at least one of their groups is linked to it.
// Restart `npm start` after editing this file.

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
    backupEmail: 'vaggarwal+priya@pingidentity.com',
    groups: ['all-apps'],
  },
  {
    email: 'arjun@example.com',
    name: 'Arjun Mehta',
    backupEmail: 'vaggarwal+arjun@pingidentity.com',
    groups: ['kestrel-account-holders', 'nimbus-subscribers'],
  },
];

// What to do when someone signs in during an outage and has no backup email on file:
//   'deny'    send nothing (safest)
//   'primary' send the code to their sign-in email instead
export const NO_BACKUP_EMAIL = 'deny';
