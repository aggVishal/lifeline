// Minimal SMTP client (zero dependencies): EHLO, STARTTLS when offered, AUTH PLAIN/LOGIN, one message.
// Port 465 uses TLS from the first byte; 587 / 25 / 2525 start plain and upgrade with STARTTLS.
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';
import crypto from 'node:crypto';

const addr = (s) => (String(s).match(/<([^>]+)>/)?.[1] || String(s)).trim();
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const wrap = (s) => s.replace(/(.{76})/g, '$1\r\n');
const encodeHeader = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

export function buildMessage({ from, to, subject, text, html, replyTo }) {
  const boundary = `ll-${crypto.randomBytes(12).toString('hex')}`;
  const host = addr(from).split('@')[1] || 'localhost';
  const headers = [
    `From: ${from}`, `To: ${to}`, ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: ${encodeHeader(subject)}`, `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${host}>`, 'MIME-Version: 1.0', 'Auto-Submitted: auto-generated',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type, body) => [`--${boundary}`, `Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', wrap(b64(body))].join('\r\n');
  const parts = [part('text/plain', text || '')];
  if (html) parts.push(part('text/html', html));
  return `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}\r\n--${boundary}--\r\n`;
}

function reader(socket) {
  let buf = '';
  const lines = [];
  const waiting = [];
  const pump = () => {
    while (waiting.length) {
      // A reply ends with "NNN text" (space after the code); "NNN-text" lines continue it.
      const end = lines.findIndex((l) => /^\d{3}(?: |$)/.test(l));
      if (end < 0) return;
      const reply = lines.splice(0, end + 1);
      waiting.shift().resolve({ code: +reply[end].slice(0, 3), text: reply.map((l) => l.slice(4)).join('\n') });
    }
  };
  const onData = (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 2); }
    pump();
  };
  const onError = (e) => { while (waiting.length) waiting.shift().reject(e); };
  const onClose = () => onError(new Error('SMTP server closed the connection'));
  socket.on('data', onData);
  socket.on('error', onError);
  socket.on('close', onClose);
  return {
    next: () => new Promise((resolve, reject) => { waiting.push({ resolve, reject }); pump(); }),
    detach: () => { socket.off('data', onData); socket.off('error', onError); socket.off('close', onClose); },
  };
}

// opts: host, port, secure, user, pass, from, to, subject, text, html, replyTo, timeoutMs, tlsOptions (tests only)
export async function smtpSend(opts) {
  const { host, port = 465, user, pass, from, to, timeoutMs = 20000, tlsOptions = {} } = opts;
  const secure = opts.secure ?? port === 465;
  if (!host) throw new Error('SMTP_HOST is not set');
  const timeoutErr = () => new Error(`SMTP timed out talking to ${host}:${port}`);
  let socket = await new Promise((resolve, reject) => {
    const s = secure
      ? tls.connect({ host, port, servername: host, ...tlsOptions }, () => resolve(s))
      : net.connect({ host, port }, () => resolve(s));
    s.once('error', (e) => reject(new Error(`Could not connect to ${host}:${port} (${e.code || e.message})`)));
    s.setTimeout(timeoutMs, () => s.destroy(timeoutErr()));
  });
  let r = reader(socket);
  const cmd = async (line, ok, label = line?.split(' ')[0]) => {
    if (line !== null) socket.write(`${line}\r\n`);
    const res = await r.next();
    if (!ok.includes(res.code)) throw new Error(`SMTP ${label} failed: ${res.code} ${res.text.split('\n')[0]}`);
    return res;
  };
  const me = os.hostname().replace(/[^\w.-]/g, '') || 'localhost';
  try {
    await cmd(null, [220], 'greeting');
    let ehlo = await cmd(`EHLO ${me}`, [250]);
    if (!secure && /^STARTTLS$/im.test(ehlo.text)) {
      await cmd('STARTTLS', [220]);
      r.detach();
      socket = await new Promise((resolve, reject) => {
        const t = tls.connect({ socket, servername: host, ...tlsOptions }, () => resolve(t));
        t.once('error', reject);
        t.setTimeout(timeoutMs, () => t.destroy(timeoutErr()));
      });
      r = reader(socket);
      ehlo = await cmd(`EHLO ${me}`, [250]);
    }
    if (user) {
      const authHint = 'AUTH (check SMTP_USER / SMTP_PASS; Gmail needs an app password)';
      if (/AUTH[ =][^\n]*PLAIN/i.test(ehlo.text) || !/AUTH[ =][^\n]*LOGIN/i.test(ehlo.text)) {
        await cmd(`AUTH PLAIN ${b64(`\u0000${user}\u0000${pass || ''}`)}`, [235], authHint);
      } else {
        await cmd('AUTH LOGIN', [334], authHint);
        await cmd(b64(user), [334], authHint);
        await cmd(b64(pass || ''), [235], authHint);
      }
    }
    await cmd(`MAIL FROM:<${addr(from)}>`, [250]);
    await cmd(`RCPT TO:<${addr(to)}>`, [250, 251], 'RCPT (recipient refused)');
    await cmd('DATA', [354]);
    socket.write(`${buildMessage(opts).replace(/^\./gm, '..')}\r\n.\r\n`);
    const done = await cmd(null, [250], 'message');
    socket.write('QUIT\r\n');
    return { id: done.text.trim() };
  } finally {
    setTimeout(() => socket.destroy(), 300);
  }
}
