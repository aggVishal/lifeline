// npm run pingone:check
// Checks your PingOne setup end to end and says exactly what to fix. Changes nothing.
import { APPS, PINGONE } from '../config.js';
import { api, list, c, requireWorkerEnv, describeTarget, tokenRequest, workerToken } from './pingone-lib.js';

const DEMO_USERS = (process.env.DEMO_USERS || 'priya@example.com,arjun@example.com')
  .split(',').map((s) => s.trim()).filter(Boolean);

let failures = 0;
let warnings = 0;
const ok = (s) => console.log(c.ok(s));
const bad = (s, fix) => { failures += 1; console.log(c.bad(s)); if (fix) console.log(c.dim(`    fix: ${fix}`)); };
const warn = (s, fix) => { warnings += 1; console.log(c.warn(s)); if (fix) console.log(c.dim(`    ${fix}`)); };

requireWorkerEnv();
console.log(c.bold('\nLifeline → PingOne check'));
console.log(`${describeTarget()}\n`);

// 1. Discovery
console.log(c.bold('Environment'));
try {
  const r = await fetch(`${PINGONE.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10000) });
  const j = await r.json();
  if (r.ok && j.issuer === PINGONE.issuer) ok(`OIDC discovery works (${j.token_endpoint})`);
  else bad(`Discovery answered HTTP ${r.status} with issuer ${j.issuer}`, 'check PINGONE_DOMAIN and PINGONE_ENV_ID');
} catch (e) {
  bad(`Cannot reach ${PINGONE.issuer} (${e.cause?.code || e.message})`, 'check PINGONE_DOMAIN, PINGONE_ENV_ID and your network/VPN');
}

// 2. Worker
try {
  await workerToken();
  ok('Worker app can get a token');
} catch (e) {
  bad(e.message);
  console.log(`\n${c.bad(`Stopping: the remaining checks need the Worker app. ${failures} problem(s).`)}`);
  process.exit(1);
}

// 3. Population
if (!PINGONE.populationId) warn('PINGONE_POPULATION_ID is not set', 'needed to create customers who signed up during an outage');
else {
  try { const p = await api('GET', `/populations/${PINGONE.populationId}`); ok(`Population "${p.name}" found`); } catch (e) { bad(`Population ${PINGONE.populationId}: ${e.message}`, 'copy the ID from Directory → Populations'); }
}

// 4. Apps
console.log(c.bold('\nApps'));
let resources = [];
try { resources = await list('/resources', 'resources'); } catch { /* reported per app */ }
const oidc = resources.find((r) => r.type === 'OPENID_CONNECT');

for (const a of Object.values(APPS)) {
  const id = process.env[`PINGONE_${a.key}_CLIENT_ID`];
  const secret = process.env[`PINGONE_${a.key}_CLIENT_SECRET`];
  if (!id || !secret) { bad(`${a.label}: no client ID/secret in .env`, 'run npm run pingone:setup'); continue; }
  let app;
  try { app = await api('GET', `/applications/${id}`); } catch (e) { bad(`${a.label}: ${e.status === 404 ? 'app not found in PingOne' : e.message}`, 'run npm run pingone:setup'); continue; }
  const problems = [];
  if (!app.enabled) problems.push(['app is disabled', 'turn the toggle on in Applications']);
  if (app.protocol !== 'OPENID_CONNECT' || app.type !== 'WEB_APP') problems.push([`type is ${app.protocol}/${app.type}`, 'it must be an OIDC Web App']);
  for (const gt of ['AUTHORIZATION_CODE', 'REFRESH_TOKEN']) if (!(app.grantTypes || []).includes(gt)) problems.push([`grant type ${gt} missing`, 'enable it under Configuration → Grant Type']);
  if (!(app.redirectUris || []).includes(a.redirectUri)) problems.push([`redirect URI ${a.redirectUri} missing`, 'add it under Configuration → Redirect URIs']);
  if (app.tokenEndpointAuthMethod && app.tokenEndpointAuthMethod !== 'CLIENT_SECRET_BASIC') problems.push([`token auth is ${app.tokenEndpointAuthMethod}`, 'set Token Endpoint Authentication Method to Client Secret Basic']);
  if (problems.length) problems.forEach(([p, fix]) => bad(`${a.label}: ${p}`, fix));
  else ok(`${a.label}: OIDC Web App configured correctly`);
  if (!(app.postLogoutRedirectUris || []).includes(a.postLogoutUri)) warn(`${a.label}: sign-off redirect ${a.postLogoutUri} not registered`, 'sign-out will stay on PingOne instead of returning to the app');

  if (oidc) {
    try {
      const grants = await list(`/applications/${id}/grants`, 'grants');
      if (!grants.some((g) => g.resource?.id === oidc.id)) warn(`${a.label}: no profile/email scope grant`, 'customers\' names and emails will be missing; run npm run pingone:setup');
    } catch { /* not critical */ }
  }

  // Secret check: a Web App can't use client_credentials, so "invalid_client" means a bad secret,
  // while "unauthorized_client"/"unsupported_grant_type" means the ID and secret are right.
  try {
    const r = await tokenRequest(id, secret);
    if (r.json.error === 'invalid_client') bad(`${a.label}: client secret in .env is wrong`, 'run npm run pingone:setup to refresh it');
    else ok(`${a.label}: client ID and secret accepted`);
  } catch (e) { warn(`${a.label}: could not test the secret (${e.message})`); }
}

// 5. Demo users
console.log(c.bold('\nDemo users'));
for (const email of DEMO_USERS) {
  try {
    const j = await api('GET', `/users?filter=${encodeURIComponent(`email eq "${email}"`)}&limit=1`);
    const u = j?._embedded?.users?.[0];
    if (!u) warn(`${email}: not found`, 'create this user in Directory → Users (and set a password)');
    else if (u.enabled === false) bad(`${email}: user is disabled`, 'enable the user');
    else ok(`${email}: found${u.population?.id && PINGONE.populationId && u.population.id !== PINGONE.populationId ? ' (in a different population)' : ''}`);
  } catch (e) { bad(`${email}: ${e.message}`); }
}
try {
  const users = await list('/users?limit=100', 'users');
  ok(`${users.length} user(s) will be synced to the backup IdP`);
} catch (e) { bad(`Listing users failed: ${e.message}`, 'give the Worker app the Identity Data Admin role'); }

console.log('');
if (failures) { console.log(c.bad(`${failures} problem(s) to fix${warnings ? `, ${warnings} warning(s)` : ''}.`)); process.exit(1); }
console.log(c.ok(`All set${warnings ? ` (${warnings} warning(s))` : ''}. Start the demo with: npm start`));
