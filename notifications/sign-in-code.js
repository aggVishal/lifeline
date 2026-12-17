// Sender template for the one-time sign-in code email.
//
//   1. SENDER and signInCodeMessage(): who the email comes from, and what it says. Used for every
//      delivery method (SMTP, or an HTTP notification API).
//   2. buildNotificationRequest(): only used with an HTTP notification API (NOTIFY_SEND_URL):
//      the JSON body it receives. Ignore it when sending through SMTP.

import '../lib/env.js'; // make sure .env is loaded before the values below are read

const env = process.env;

// ---------------------------------------------------------------------------
// 1. Sender and message
// ---------------------------------------------------------------------------
export const SENDER = {
  name: env.MAIL_FROM_NAME || env.NOTIFY_SENDER_NAME || 'Account security',
  // With SMTP the sender must be the mailbox you log in with (or an alias it is allowed to send as).
  email: env.MAIL_FROM_EMAIL || env.NOTIFY_SENDER_EMAIL || env.SMTP_USER || 'no-reply@example.com',
  replyTo: env.MAIL_REPLY_TO || env.NOTIFY_REPLY_TO || undefined,
};

// If your notification API stores templates itself, set NOTIFY_TEMPLATE_ID and the API will
// render the email from `variables`. Otherwise the subject/text/html below are sent as-is.
export const TEMPLATE_ID = env.NOTIFY_TEMPLATE_ID || null;

export const CODE_MINUTES = 5;

export function signInCodeMessage({ code, name, signInEmail, minutes = CODE_MINUTES }) {
  const first = String(name || '').split(' ')[0] || 'there';
  const subject = `${code} is your sign-in code`;
  const text = [
    `Hi ${first},`,
    '',
    `Your sign-in code is ${code}. It expires in ${minutes} minutes.`,
    '',
    `Someone is signing in as ${signInEmail}. Our main sign-in service is temporarily unavailable,`,
    'so we sent this code to the backup email on your account.',
    '',
    'If this wasn’t you, ignore this email. Without the code, nobody can sign in.',
    '',
    'Tip: this email may have landed in spam. Mark it "Not spam" so future codes reach your inbox.',
    '',
    `— ${SENDER.name}`,
  ].join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;padding:24px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;padding:32px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1a1a1a">
<tr><td style="font-size:16px;line-height:1.5">
<p style="margin:0 0 16px">Hi ${escapeHtml(first)},</p>
<p style="margin:0 0 8px">Your sign-in code is</p>
<p style="margin:0 0 16px;font-size:36px;font-weight:700;letter-spacing:10px;font-family:Menlo,Consolas,monospace">${code}</p>
<p style="margin:0 0 24px">It expires in ${minutes} minutes.</p>
<p style="margin:0 0 12px;font-size:14px;color:#555">Someone is signing in as <b>${escapeHtml(signInEmail)}</b>. Our main sign-in service is temporarily unavailable, so we sent this code to the backup email on your account.</p>
<p style="margin:0 0 12px;font-size:14px;color:#555">If this wasn’t you, ignore this email. Without the code, nobody can sign in.</p>
<p style="margin:0;font-size:13px;color:#777">Found this in spam? Mark it “Not spam” so future codes reach your inbox.</p>
</td></tr></table>
<p style="font-family:-apple-system,'Segoe UI',Roboto,sans-serif;font-size:12px;color:#888;margin:16px 0 0">${escapeHtml(SENDER.name)}</p>
</td></tr></table></body></html>`;
  return { subject, text, html };
}

// ---------------------------------------------------------------------------
// 2. Request to the company notification API (POST NOTIFY_SEND_URL, Bearer token)
// ---------------------------------------------------------------------------
// `reference` is unique per message: use it as an idempotency key so a retry never sends twice.
export function buildNotificationRequest({ to, toName, code, signInEmail, message, reference }) {
  return {
    headers: { 'Idempotency-Key': reference },
    body: {
      channel: 'email',
      priority: 'high',
      reference,
      sender: { name: SENDER.name, email: SENDER.email, ...(SENDER.replyTo ? { replyTo: SENDER.replyTo } : {}) },
      recipients: [{ email: to, name: toName || to }],
      ...(TEMPLATE_ID
        ? { templateId: TEMPLATE_ID, variables: { code, name: toName, signInEmail, minutes: CODE_MINUTES } }
        : { subject: message.subject, content: { text: message.text, html: message.html } }),
      metadata: { purpose: 'sign-in-code', source: 'lifeline-backup-idp' },
    },
  };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
