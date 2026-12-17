// Helpers for the PingOne setup and check scripts: Worker-app token, Management API calls, .env writing.
import fs from 'node:fs';
import { ENV_FILE, parseEnv } from '../lib/env.js';
import { PINGONE } from '../config.js';

export const c = {
  ok: (s) => `\x1b[32m✓\x1b[0m ${s}`,
  bad: (s) => `\x1b[31m✗\x1b[0m ${s}`,
  warn: (s) => `\x1b[33m!\x1b[0m ${s}`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};

export function requireWorkerEnv() {
  const missing = [];
  if (!PINGONE.envId) missing.push('PINGONE_ENV_ID');
  if (!PINGONE.worker.clientId) missing.push('PINGONE_WORKER_CLIENT_ID');
  if (!PINGONE.worker.clientSecret) missing.push('PINGONE_WORKER_CLIENT_SECRET');
  if (missing.length) {
    console.error(c.bad(`Missing in .env: ${missing.join(', ')}`));
    console.error(c.dim('  Copy .env.example to .env and fill in your environment ID and Worker app credentials.'));
    process.exit(1);
  }
}

export function describeTarget() {
  return [
    `  Domain:        ${PINGONE.domain}`,
    `  Environment:   ${PINGONE.envId}`,
    `  Issuer:        ${PINGONE.issuer}`,
    `  Management:    ${PINGONE.envApi}`,
  ].join('\n');
}

const basic = (id, secret) => `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString('base64')}`;

export async function tokenRequest(clientId, clientSecret, params = { grant_type: 'client_credentials' }) {
  const r = await fetch(`${PINGONE.issuer}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic(clientId, clientSecret) },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(15000),
  });
  let json = {};
  try { json = await r.json(); } catch { /* non-JSON */ }
  return { status: r.status, ok: r.ok, json };
}

let token = null;
export async function workerToken() {
  if (token) return token;
  let r;
  try {
    r = await tokenRequest(PINGONE.worker.clientId, PINGONE.worker.clientSecret);
  } catch (e) {
    throw new Error(`Could not reach ${PINGONE.issuer}/token (${e.cause?.code || e.message}). Check PINGONE_DOMAIN and your network.`);
  }
  if (!r.ok) {
    const hint = r.json.error === 'invalid_client'
      ? 'Worker client ID or secret is wrong, or the Worker app is disabled.'
      : 'Check that the Worker app has the Client Credentials grant and is enabled.';
    throw new Error(`Worker token failed: HTTP ${r.status} ${r.json.error || ''} ${r.json.error_description || ''}\n  ${hint}`);
  }
  token = r.json.access_token;
  return token;
}

export class ApiError extends Error {
  constructor(method, path, status, body) {
    const details = (body?.details || []).map((d) => `\n    - ${d.target ? `${d.target}: ` : ''}${d.message}`).join('');
    let hint = '';
    if (status === 403) hint = '\n  The Worker app lacks a role for this. Give it "Client Application Developer" and "Identity Data Admin" on this environment.';
    if (status === 401) hint = '\n  The Worker token was rejected. Check the Worker app credentials.';
    super(`${method} ${path} → HTTP ${status} ${body?.code || ''}: ${body?.message || ''}${details}${hint}`);
    this.status = status;
    this.body = body;
  }
}

export async function api(method, path, body) {
  const url = path.startsWith('http') ? path : `${PINGONE.envApi}${path}`;
  const r = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${await workerToken()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  let json = null;
  const text = await r.text();
  try { json = text ? JSON.parse(text) : null; } catch { json = { message: text.slice(0, 300) }; }
  if (!r.ok) throw new ApiError(method, path.replace(PINGONE.envApi, ''), r.status, json);
  return json;
}

// Follows _links.next to collect every item of a collection.
export async function list(path, key) {
  const out = [];
  let next = path;
  while (next) {
    const j = await api('GET', next);
    out.push(...(j?._embedded?.[key] || []));
    next = j?._links?.next?.href || null;
  }
  return out;
}

// Sets keys in .env, keeping every other line (and comments) as they are.
export function writeEnv(updates) {
  const lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/) : [];
  const done = new Set();
  const outLines = lines.map((line) => {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=/);
    if (m && m[1] in updates) { done.add(m[1]); return `${m[1]}=${updates[m[1]]}`; }
    return line;
  });
  const extra = Object.keys(updates).filter((k) => !done.has(k));
  if (extra.length) {
    if (outLines.length && outLines[outLines.length - 1] !== '') outLines.push('');
    outLines.push('# Written by npm run pingone:setup');
    for (const k of extra) outLines.push(`${k}=${updates[k]}`);
  }
  fs.writeFileSync(ENV_FILE, `${outLines.join('\n').replace(/\n+$/, '')}\n`, { mode: 0o600 });
}

export function readEnvFile() {
  return fs.existsSync(ENV_FILE) ? parseEnv(fs.readFileSync(ENV_FILE, 'utf8')) : {};
}
