// How the control plane talks to the primary IdP's admin side:
// list customers (for sync to the backup) and create customers (after an outage).
// `primaryFetch` goes through the chaos switch, so an outage also breaks these calls.
import { form, jsonReq } from '../lib/http.js';
import { PRIMARY, ADMIN_KEY } from '../config.js';

export function makeAdapter({ primaryFetch, mgmtFetch }) {
  return PRIMARY.kind === 'pingone' ? pingone({ primaryFetch, mgmtFetch }) : mock({ primaryFetch });
}

function mock({ primaryFetch }) {
  const admin = { 'x-admin-key': ADMIN_KEY };
  return {
    async listUsers() {
      const r = await primaryFetch('/admin/users', { headers: admin });
      if (!r.ok) throw new Error(`mock list users ${r.status}`);
      return (await r.json()).users.map(({ id, email, name }) => ({ id, email, name }));
    },
    async createUser(u) {
      // The mock lets us keep the same ID. In real PingOne a new ID is assigned (see below).
      const r = await primaryFetch('/admin/users', jsonReq({ users: [{ id: u.id, email: u.email, name: u.name }] }, admin));
      if (!r.ok) throw new Error(`mock create user ${r.status}`);
      return { primaryId: u.id };
    },
  };
}

// Real PingOne via the Management API, using a Worker application (client credentials).
// Required env: PINGONE_WORKER_CLIENT_ID, PINGONE_WORKER_CLIENT_SECRET, PINGONE_POPULATION_ID.
// The worker app needs a role that can read and create users (e.g. Identity Data Admin).
function pingone({ primaryFetch, mgmtFetch }) {
  const m = PRIMARY.management;
  let cached = { token: null, exp: 0 };

  async function token() {
    if (cached.token && cached.exp > Date.now() + 30000) return cached.token;
    const basic = Buffer.from(`${m.clientId}:${m.clientSecret}`).toString('base64');
    const req = form({ grant_type: 'client_credentials' });
    req.headers.authorization = `Basic ${basic}`;
    const r = await primaryFetch('/token', req);
    if (!r.ok) throw new Error(`PingOne worker token ${r.status}: ${await r.text()}`);
    const j = await r.json();
    cached = { token: j.access_token, exp: Date.now() + j.expires_in * 1000 };
    return cached.token;
  }

  const fullName = (u) => [u.name?.given, u.name?.family].filter(Boolean).join(' ') || u.username || u.email;

  return {
    async listUsers() {
      const out = [];
      let url = `${m.apiBase}/users?limit=100`;
      while (url) {
        const r = await mgmtFetch(url, { headers: { authorization: `Bearer ${await token()}` } });
        if (!r.ok) throw new Error(`PingOne list users ${r.status}: ${await r.text()}`);
        const j = await r.json();
        for (const u of j._embedded?.users || []) if (u.email) out.push({ id: u.id, email: u.email, name: fullName(u) });
        url = j._links?.next?.href || null;
      }
      return out;
    },
    async createUser(u) {
      const body = { email: u.email, username: u.email, name: { given: u.name }, population: { id: m.populationId } };
      const r = await mgmtFetch(`${m.apiBase}/users`, jsonReq(body, { authorization: `Bearer ${await token()}` }));
      if (!r.ok) throw new Error(`PingOne create user ${r.status}: ${await r.text()}`);
      const j = await r.json();
      // PingOne assigns its own ID. Lifeline records the mapping so apps can merge the two.
      return { primaryId: j.id };
    },
  };
}
