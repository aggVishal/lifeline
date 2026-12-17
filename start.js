// Starts every Lifeline service in one terminal. Ctrl+C stops them all.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT, PRIMARY_KIND, PRIMARY, URLS, APPS } from './config.js';

const services = [
  ...(PRIMARY_KIND === 'mock' ? [['mock-ping', '\x1b[34m']] : []),
  ['backup-idp', '\x1b[33m'],
  ['control-plane', '\x1b[35m'],
  ['shop-app', '\x1b[32m'],
  ['bank-app', '\x1b[36m'],
  ['support-app', '\x1b[95m'],
];

const children = [];
for (const [name, color] of services) {
  const child = spawn(process.execPath, [path.join(ROOT, 'services', `${name}.js`)], { env: process.env });
  const tag = `${color}${name.padEnd(13)}\x1b[0m`;
  const pipe = (stream) => stream.on('data', (d) => String(d).trimEnd().split('\n').forEach((l) => console.log(`${tag} ${l}`)));
  pipe(child.stdout);
  pipe(child.stderr);
  child.on('exit', (code) => console.log(`${tag} exited (${code})`));
  children.push(child);
}

setTimeout(() => {
  const apps = Object.values(APPS).map((a) => `  ${a.label.padEnd(17)}${a.url}`).join('\n');
  console.log(`\n  Primary IdP:     ${PRIMARY.label} (${PRIMARY.issuer})\n${apps}\n  Control plane:   ${URLS.cp}\n  Demo inbox:      ${URLS.backup}/outbox\n`);
}, 800);

const stop = () => { children.forEach((c) => c.kill()); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
