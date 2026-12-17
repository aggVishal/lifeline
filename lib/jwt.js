// RS256 JWT signing and verification using only node:crypto.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const b64u = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

// Load an RSA signing key from disk, or create and save one on first run.
export function loadOrCreateKey(file) {
  let pem, kid;
  if (fs.existsSync(file)) {
    ({ pem, kid } = JSON.parse(fs.readFileSync(file, 'utf8')));
  } else {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    kid = crypto.randomUUID();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ pem, kid }), { mode: 0o600 });
  }
  const privateKey = crypto.createPrivateKey(pem);
  const publicJwk = { ...crypto.createPublicKey(privateKey).export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { privateKey, publicJwk, kid };
}

export function sign(payload, key) {
  const data = `${b64u({ alg: 'RS256', typ: 'JWT', kid: key.kid })}.${b64u(payload)}`;
  const sig = crypto.sign('sha256', Buffer.from(data), key.privateKey);
  return `${data}.${sig.toString('base64url')}`;
}

export function decode(token) {
  const [h, p] = String(token).split('.');
  return { header: JSON.parse(Buffer.from(h, 'base64url')), payload: JSON.parse(Buffer.from(p, 'base64url')) };
}

// Verify signature against a JWKS ({keys: [...]}) and check standard claims.
export function verify(token, jwks, { issuer, audience, nonce, ignoreExpiry = false } = {}) {
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('malformed token');
  const { header, payload } = decode(token);
  if (header.alg !== 'RS256') throw new Error(`unsupported alg ${header.alg}`);
  const jwk = (jwks.keys || []).find((k) => k.kid === header.kid) || (header.kid ? null : jwks.keys?.[0]);
  if (!jwk) throw new Error('signing key not found in JWKS');
  const pub = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const ok = crypto.verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), pub, Buffer.from(parts[2], 'base64url'));
  if (!ok) throw new Error('bad signature');
  const now = Math.floor(Date.now() / 1000);
  if (!ignoreExpiry && payload.exp && payload.exp < now - 30) throw new Error('token expired');
  if (issuer && payload.iss !== issuer) throw new Error(`issuer mismatch: ${payload.iss}`);
  if (audience) {
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(audience)) throw new Error('audience mismatch');
  }
  if (nonce !== undefined && payload.nonce !== nonce) throw new Error('nonce mismatch');
  return payload;
}
