// npm run pingone:setup
// Creates (or updates) the Lifeline demo apps as OIDC Web Apps in your PingOne environment,
// grants them the openid/profile/email scopes, and writes their client IDs and secrets to .env.
// Safe to run again: existing apps (matched by name) are updated, not duplicated.
//
// Flags:  --dry-run   show what would change, write nothing
//         --print     print the app settings that would be sent, then exit (no network)
import { APPS, PINGONE } from '../config.js';
import { api, list, c, requireWorkerEnv, describeTarget, writeEnv } from './pingone-lib.js';

const DRY = process.argv.includes('--dry-run');
const SCOPES = ['profile', 'email'];
const OLD_NAMES = { store: 'Lifeline Store', bank: 'Lifeline Bank', support: 'Lifeline Support' };

function appBody(a) {
  return {
    name: a.label,
    description: `Lifeline hackathon demo app (${a.name}). Managed by npm run pingone:setup.`,
    enabled: true,
    protocol: 'OPENID_CONNECT',
    type: 'WEB_APP',
    grantTypes: ['AUTHORIZATION_CODE', 'REFRESH_TOKEN'],
    responseTypes: ['CODE'],
    tokenEndpointAuthMethod: 'CLIENT_SECRET_BASIC',
    redirectUris: [a.redirectUri],
    postLogoutRedirectUris: [a.postLogoutUri],
    pkceEnforcement: 'OPTIONAL',
    refreshTokenDuration: 8 * 3600,          // 8 hours
    refreshTokenRollingDuration: 7 * 86400,  // 7 days
  };
}

if (process.argv.includes('--print')) {
  for (const a of Object.values(APPS)) console.log(JSON.stringify(appBody(a), null, 2));
  process.exit(0);
}

requireWorkerEnv();
console.log(c.bold(`\nLifeline → PingOne setup${DRY ? ' (dry run: nothing will be changed)' : ''}`));
console.log(describeTarget());
console.log('');

try {
  // 1. The built-in OpenID Connect resource and the scopes our apps need.
  const resources = await list('/resources', 'resources');
  const oidc = resources.find((r) => r.type === 'OPENID_CONNECT') || resources.find((r) => r.name === 'openid');
  if (!oidc) throw new Error('Could not find the OpenID Connect resource in this environment.');
  const scopes = (await list(`/resources/${oidc.id}/scopes`, 'scopes')).filter((s) => SCOPES.includes(s.name));
  const missingScopes = SCOPES.filter((n) => !scopes.some((s) => s.name === n));
  if (missingScopes.length) console.log(c.warn(`OpenID resource has no scope(s): ${missingScopes.join(', ')}; continuing without them`));
  console.log(c.ok(`OpenID Connect resource found (scopes: openid, ${scopes.map((s) => s.name).join(', ')})`));

  // 2. Apps: create or update by name.
  const existing = await list('/applications', 'applications');
  const envUpdates = { PRIMARY: 'pingone' };

  for (const a of Object.values(APPS)) {
    const body = appBody(a);
    // Match an app created earlier: by the client ID already in .env, then by name (current or old).
    const knownId = process.env[`PINGONE_${a.key}_CLIENT_ID`];
    let app = existing.find((x) => knownId && x.id === knownId)
      || existing.find((x) => x.name === a.label)
      || existing.find((x) => x.name === OLD_NAMES[a.name]);
    if (DRY) {
      console.log(c.ok(`${a.label}: would ${app ? 'update' : 'create'} OIDC Web App (redirect ${a.redirectUri})`));
      continue;
    }
    if (app) {
      const renamed = app.name !== a.label ? ` (renamed from ${app.name})` : '';
      app = await api('PUT', `/applications/${app.id}`, body);
      console.log(c.ok(`${a.label}: updated${renamed} (${app.id})`));
    } else {
      app = await api('POST', '/applications', body);
      console.log(c.ok(`${a.label}: created (${app.id})`));
    }

    // 3. Scope grant: openid resource → profile, email.
    if (scopes.length) {
      const grants = await list(`/applications/${app.id}/grants`, 'grants');
      const g = grants.find((x) => x.resource?.id === oidc.id);
      const wanted = { resource: { id: oidc.id }, scopes: scopes.map((s) => ({ id: s.id })) };
      const has = new Set((g?.scopes || []).map((s) => s.id));
      if (!g) {
        await api('POST', `/applications/${app.id}/grants`, wanted);
        console.log(c.dim(`    granted scopes: ${scopes.map((s) => s.name).join(', ')}`));
      } else if (scopes.some((s) => !has.has(s.id))) {
        await api('PUT', `/applications/${app.id}/grants/${g.id}`, wanted);
        console.log(c.dim(`    updated scopes: ${scopes.map((s) => s.name).join(', ')}`));
      }
    }

    // 4. Client secret.
    const secret = await api('GET', `/applications/${app.id}/secret`);
    if (!secret?.secret) throw new Error(`No client secret returned for ${a.label}`);
    envUpdates[`PINGONE_${a.key}_CLIENT_ID`] = app.id;
    envUpdates[`PINGONE_${a.key}_CLIENT_SECRET`] = secret.secret;
  }

  if (DRY) {
    console.log(`\n${c.dim('Dry run finished. Run without --dry-run to apply.')}`);
    process.exit(0);
  }

  writeEnv(envUpdates);
  console.log(c.ok(`Wrote client IDs and secrets for ${Object.keys(APPS).length} apps to .env (and PRIMARY=pingone)`));
  console.log(`\nNext:\n  1. npm run pingone:check   ${c.dim('verify everything before the demo')}\n  2. npm start\n`);
  console.log(c.dim(`Sign-in uses this environment's default sign-on policy. Population for outage sign-ups: ${PINGONE.populationId || '(not set)'}`));
} catch (e) {
  console.error(`\n${c.bad(e.message)}`);
  process.exit(1);
}
