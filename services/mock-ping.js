// Local stand-in for PingOne so the whole project runs offline.
// Set PRIMARY=pingone to use a real PingOne environment instead (this service is then not needed).
import path from 'node:path';
import { createIdp, hashFields } from '../lib/oidc-idp.js';
import { PORTS, URLS, DATA_DIR, TIMING, APPS, localClients } from '../config.js';

const idp = createIdp({
  name: 'mock-ping',
  label: 'Mock PingOne',
  tag: 'local stand-in for the primary IdP',
  accent: '#1b4fa8',
  issuer: URLS.mock,
  keyFile: path.join(DATA_DIR, 'mock-ping-key.json'),
  usersFile: path.join(DATA_DIR, 'mock-ping-users.json'),
  clients: localClients(Object.fromEntries(Object.keys(APPS).map((n) => [n, { id: n, secret: `${n}-primary-secret` }]))),
  method: 'password',
  acr: 'mock-ping-password',
  accessTtlSec: TIMING.accessTtlSec,
  refreshTtlSec: TIMING.primaryRefreshTtlSec,
});

// Seed demo customers on first run.
if (!Object.keys(idp.users.data.users).length) {
  const seed = [
    { id: '7d1f0c3a-1111-4c7e-9a10-aaaaaaaaaaa1', email: 'priya@example.com', name: 'Priya Sharma' },
    { id: '7d1f0c3a-2222-4c7e-9a10-aaaaaaaaaaa2', email: 'arjun@example.com', name: 'Arjun Mehta' },
    { id: '7d1f0c3a-3333-4c7e-9a10-aaaaaaaaaaa3', email: 'meera@example.com', name: 'Meera Iyer' },
  ];
  for (const u of seed) idp.users.data.users[u.id] = { ...u, ...hashFields('Password123!') };
  idp.users.save();
}

await idp.app.listen(PORTS.mock);
console.log(`[mock-ping] listening on ${URLS.mock} (demo password for all users: Password123!)`);
