// Tiny zero-dependency HTTP framework: routing, body/cookie parsing, response helpers.
import http from 'node:http';

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore bad cookie */ }
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1e6) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseBody(req, raw) {
  const type = req.headers['content-type'] || '';
  if (!raw.length) return {};
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw.toString()));
  if (type.includes('application/json')) { try { return JSON.parse(raw.toString()); } catch { return {}; } }
  return {};
}

function decorate(res) {
  const cookies = [];
  res.cookie = (name, value, opts = {}) => {
    let c = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax`;
    if (opts.maxAge != null) c += `; Max-Age=${opts.maxAge}`;
    cookies.push(c);
  };
  res.clearCookie = (name) => cookies.push(`${name}=; Path=/; Max-Age=0`);
  const send = (status, type, body, extra = {}) => {
    const headers = { 'content-type': type, ...extra };
    if (cookies.length) headers['set-cookie'] = cookies;
    res.writeHead(status, headers);
    res.end(body);
  };
  res.html = (s, status = 200) => send(status, 'text/html; charset=utf-8', s);
  res.json = (o, status = 200) => send(status, 'application/json', JSON.stringify(o), { 'cache-control': 'no-store' });
  res.redirect = (location, status = 302) => send(status, 'text/plain', '', { location });
  res.send = (status, headers, body) => {
    if (cookies.length) headers['set-cookie'] = cookies;
    res.writeHead(status, headers);
    res.end(body);
  };
}

export function createApp(name) {
  const routes = [];
  const befores = [];

  async function handle(req, res) {
    decorate(res);
    const url = new URL(req.url, 'http://local');
    const raw = await readBody(req);
    const ctx = {
      path: url.pathname,
      search: url.search,
      query: Object.fromEntries(url.searchParams),
      cookies: parseCookies(req.headers.cookie),
      raw,
      body: parseBody(req, raw),
    };
    for (const b of befores) if ((await b(req, res, ctx)) === false) return;
    for (const r of routes) {
      if (r.method !== '*' && r.method !== req.method) continue;
      const hit = r.path.endsWith('*') ? ctx.path.startsWith(r.path.slice(0, -1)) : ctx.path === r.path;
      if (hit) return r.handler(req, res, ctx);
    }
    res.html('<h1>Not found</h1>', 404);
  }

  return {
    get: (path, handler) => routes.push({ method: 'GET', path, handler }),
    post: (path, handler) => routes.push({ method: 'POST', path, handler }),
    any: (path, handler) => routes.push({ method: '*', path, handler }),
    before: (fn) => befores.push(fn),
    listen(port) {
      const server = http.createServer((req, res) => {
        handle(req, res).catch((err) => {
          console.error(`[${name}] ${req.method} ${req.url}:`, err.message);
          if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' });
          res.end('Internal error');
        });
      });
      return new Promise((resolve) => server.listen(port, () => resolve(server)));
    },
  };
}

// fetch with a timeout. Network errors and timeouts throw; HTTP errors return the response.
export function fetchT(url, opts = {}, ms = 3000) {
  return fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
}

export function form(obj) {
  return { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(obj).toString() };
}

export function jsonReq(obj, headers = {}) {
  return { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(obj) };
}
