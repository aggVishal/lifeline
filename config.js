// Central configuration for every Lifeline service.
// Values come from environment variables or the .env file in the project folder (see .env.example).
import './lib/env.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;
export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = env.DATA_DIR || path.join(ROOT, 'data');
const host = env.PUBLIC_HOST || 'localhost';

export const ADMIN_KEY = env.ADMIN_KEY || 'dev-admin-key';

// ---------------------------------------------------------------------------
// Demo customer apps. Each one is a separate OIDC client in PingOne.
// `key` is used in env var names: PINGONE_<KEY>_CLIENT_ID / _CLIENT_SECRET.
// ---------------------------------------------------------------------------
export const APPS = {
  store: { key: 'STORE', label: 'Saffron Market', kind: 'Grocery and home delivery', port: +env.STORE_PORT || 3000, accent: '#1F6B45' },
  bank: { key: 'BANK', label: 'Kestrel Bank', kind: 'Online banking', port: +env.BANK_PORT || 3001, accent: '#13294B' },
  support: { key: 'SUPPORT', label: 'Nimbus Fibre', kind: 'Broadband help centre', port: +env.SUPPORT_PORT || 3002, accent: '#5B3DF5' },
};
for (const [name, a] of Object.entries(APPS)) {
  a.name = name;
  a.url = env[`${a.key}_URL`] || `http://${host}:${a.port}`;
  a.redirectUri = `${a.url}/callback`;
  a.postLogoutUri = `${a.url}/`;
}

export const PORTS = {
  cp: +env.CP_PORT || 4000,
  mock: +env.MOCK_PORT || 4100,
  backup: +env.BACKUP_PORT || 4200,
};
export const URLS = {
  cp: env.CP_URL || `http://${host}:${PORTS.cp}`,
  mock: env.MOCK_URL || `http://${host}:${PORTS.mock}`,
  backup: env.BACKUP_URL || `http://${host}:${PORTS.backup}`,
};

// Registered redirect / post-logout URIs per app (used by every IdP and by the login router).
export const REDIRECT_URIS = Object.fromEntries(Object.values(APPS).map((a) => [a.name, [a.redirectUri]]));
export const POST_LOGOUT_URIS = Object.fromEntries(Object.values(APPS).map((a) => [a.name, [a.postLogoutUri]]));

// ---------------------------------------------------------------------------
// PingOne. PINGONE_DOMAIN is the base domain of your PingOne deployment:
//   pingone.com (NA, default) · pingone.eu · pingone.asia · pingone.ca · pingone.com.au
//   or a test deployment such as test-one-pingone.com
// Auth endpoints live on auth.<domain>, the Management API on api.<domain>.
// ---------------------------------------------------------------------------
export const PINGONE = {
  domain: env.PINGONE_DOMAIN || (env.PINGONE_TLD ? `pingone.${env.PINGONE_TLD}` : 'pingone.com'),
  envId: env.PINGONE_ENV_ID,
  populationId: env.PINGONE_POPULATION_ID,
  worker: { clientId: env.PINGONE_WORKER_CLIENT_ID, clientSecret: env.PINGONE_WORKER_CLIENT_SECRET },
};
PINGONE.authBase = env.PINGONE_AUTH_BASE || `https://auth.${PINGONE.domain}`;
PINGONE.apiBase = env.PINGONE_API_BASE || `https://api.${PINGONE.domain}/v1`;
PINGONE.issuer = `${PINGONE.authBase}/${PINGONE.envId}/as`;
PINGONE.envApi = `${PINGONE.apiBase}/environments/${PINGONE.envId}`;

// ---------------------------------------------------------------------------
// Primary IdP: the local mock (default) or your PingOne environment (PRIMARY=pingone).
// ---------------------------------------------------------------------------
export const PRIMARY_KIND = env.PRIMARY === 'pingone' ? 'pingone' : 'mock';

function pingonePrimary() {
  if (!PINGONE.envId) throw new Error('PRIMARY=pingone needs PINGONE_ENV_ID (in .env)');
  return {
    kind: 'pingone',
    label: 'PingOne',
    issuer: PINGONE.issuer,
    authorizeUrl: `${PINGONE.issuer}/authorize`,
    signoffUrl: `${PINGONE.issuer}/signoff`,
    scope: env.PINGONE_SCOPES || 'openid profile email',
    clients: Object.fromEntries(Object.values(APPS).map((a) => [a.name, {
      id: env[`PINGONE_${a.key}_CLIENT_ID`], secret: env[`PINGONE_${a.key}_CLIENT_SECRET`],
    }])),
    management: {
      tokenUrl: `${PINGONE.issuer}/token`,
      apiBase: PINGONE.envApi,
      clientId: PINGONE.worker.clientId,
      clientSecret: PINGONE.worker.clientSecret,
      populationId: PINGONE.populationId,
    },
  };
}

function mockPrimary() {
  return {
    kind: 'mock',
    label: 'Mock PingOne',
    issuer: URLS.mock,
    authorizeUrl: `${URLS.mock}/authorize`,
    signoffUrl: `${URLS.mock}/signoff`,
    scope: 'openid profile email offline_access',
    clients: Object.fromEntries(Object.keys(APPS).map((n) => [n, { id: n, secret: `${n}-primary-secret` }])),
  };
}

export const PRIMARY = PRIMARY_KIND === 'pingone' ? pingonePrimary() : mockPrimary();

// Apps and the control plane reach the primary's back channel through the control plane's proxy,
// which is where the chaos switch lives.
export const PRIMARY_BACKCHANNEL = `${URLS.cp}/primary`;

export const BACKUP = {
  kind: 'backup',
  label: 'Lifeline backup IdP',
  issuer: URLS.backup,
  authorizeUrl: `${URLS.backup}/authorize`,
  signoffUrl: `${URLS.backup}/signoff`,
  scope: 'openid profile email offline_access',
  clients: Object.fromEntries(Object.keys(APPS).map((n) => [n, { id: n, secret: `${n}-backup-secret` }])),
};

// Client registrations for the two IdPs Lifeline runs itself (mock + backup).
export function localClients(idpClients) {
  return Object.fromEntries(Object.values(APPS).map((a) => [idpClients[a.name].id, {
    secret: idpClients[a.name].secret, redirectUris: REDIRECT_URIS[a.name], postLogoutUris: POST_LOGOUT_URIS[a.name],
  }]));
}

// ---------------------------------------------------------------------------
// Timing and policy. Defaults are tuned for a live demo, not production.
// ---------------------------------------------------------------------------
export const TIMING = {
  probeMs: +env.PROBE_MS || 3000,               // health check interval
  probeTimeoutMs: +env.PROBE_TIMEOUT_MS || 2500,
  failThreshold: +env.FAIL_THRESHOLD || 3,      // consecutive failures before failover
  failbackStableMs: +env.FAILBACK_STABLE_MS || 15000, // healthy this long before failback
  syncMs: +env.SYNC_MS || 60000,                // primary -> backup user sync
  accessTtlSec: +env.ACCESS_TTL_SEC || 60,      // access token lifetime (Lifeline's own IdPs)
  primaryRefreshTtlSec: +env.PRIMARY_REFRESH_TTL_SEC || 8 * 3600,
  backupRefreshTtlSec: +env.BACKUP_REFRESH_TTL_SEC || 3600, // continuity sessions are short
  graceMs: +env.GRACE_MS || 4 * 3600 * 1000,    // keep sessions alive this long in an outage
  graceRetryMs: +env.GRACE_RETRY_MS || 10000,   // while kept alive, retry the IdP this often
  approvalTimeoutMs: +env.APPROVAL_TIMEOUT_MS || 0, // approval mode: switch anyway after this long (0 = wait for a person)
};

// Apps place no extra limits on customers signed in through the backup sign-in. Sessions still
// carry lowAssurance / acr="continuity", so limits can be added back per app if ever needed.
