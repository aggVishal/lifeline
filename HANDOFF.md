# Handoff: Lifeline (PingOne identity continuity)

## Goal
Hackathon project: keep customers signed in to apps protected by PingOne when PingOne is down. Running sessions stay alive; new sign-ins fail over to a backup IdP that emails a one-time code to the customer's backup email. Demo with 2 users (Priya, Arjun) against a real PingOne test env.

## Done this session
- Built zero-dependency Node project (Node 20+); see README.md for full architecture and file map.
- Control plane + live ICU-style dashboard (`services/control-plane.js`, `services/dashboard.html`): health probes, chaos switch, login router, user sync, Automatic failover switch (approval mode default, setting persisted in `data/control-plane-settings.json`).
- Backup IdP (`services/backup-idp.js`, `services/backup-login-page.js`, `lib/oidc-idp.js`): OTP to backup email, SSO, groups claim, app access enforcement, redesigned sign-in page with spam reminder.
- Backup directory (`directory/backup-directory.js`): users (email, backupEmail, groups) + groups linked to apps. Now only Priya (all apps) and Arjun (bank, support).
- Email over SMTP (`lib/smtp.js`, `lib/notifier.js`, `notifications/sign-in-code.js`, `scripts/mail-test.js`); optional OIDC notification-API mode kept but unused.
- 3 demo apps with shared kit: Saffron Market :3000, Kestrel Bank :3001, Nimbus Fibre :3002 (`services/*-app.js`, `lib/demo-app-kit.js`, `lib/kit-client.js`).
- PingOne setup/check scripts (`scripts/pingone-*.js`), `.env.example`.
- Tests: `npm test` = notify (14) + SMTP (12) + e2e (44), all passing on the Mac.

## Decisions & reasons
- Fictional app brands only; user asked for Bank of America / FIFA, declined (no real-brand look-alike sites).
- 4th app (Pitchside ticketing) started then dropped at user's request; do not re-add.
- Apps must look identical on PingOne vs backup sign-in: no banners, no "backup" chip, no limits. Sessions still carry `lowAssurance`/`acr=continuity` internally.
- All app-level restrictions removed at user's request; access control lives at the IdP (directory group→app links).
- Only backup-directory users get codes; unknown emails get the same page but nothing is sent (no account enumeration). Codes are sent in the background. Outage sign-ups removed.
- Company notification API dropped (user can't use it) → Gmail SMTP with app password.
- Tests use `test/fixtures/backup-directory.js` (has Meera) so they never depend on the real directory.

## Current state
- Works: full outage story offline (`npm run demo:offline`) and all tests.
- `.env` has PRIMARY=pingone, SMTP for aggarwalvishal901@gmail.com (16-char app password). `npm run mail:test -- --directory` succeeded.
- Unconfirmed: user reported OTP not arriving via the real app flow; diagnosis showed config is correct, so the likely cause is a stale `npm start` (started before SMTP fix) or entering the backup email instead of the sign-in email. Not yet confirmed fixed.
- Unverified live: `pingone:setup` / `pingone:check` against the real PingOne env (only tested against a fake API). User mentioned switching to `ort-one-pingone.com` env because test env was down; status unknown.

## Next steps
1. Confirm OTP arrives end to end: restart `npm start`, sign in on backup page as `priya@example.com`, check terminal line `✓ code for … sent to …`.
2. Run `npm run pingone:setup` then `npm run pingone:check` on the real env; fix any field mismatches in `scripts/pingone-setup.js`.
3. Mirror directory groups/app access in PingOne (Applications → Access) so normal mode matches backup mode.
4. Rehearse the README demo script with Priya and Arjun.

## Gotchas
- Services read `.env` only at start: restart after any `.env` or directory edit.
- On the backup page enter the SIGN-IN email (priya@example.com), not the backup address.
- Backup emails `vaggarwal+…@pingidentity.com`: corporate mail may quarantine Gmail-sent mail; check spam/quarantine.
- Never print/commit `.env` secrets. Claude's sandbox and the Mac VM shell can't reach Gmail or PingOne; the user runs network steps.
- Project CLAUDE.md requires a "Changes" + "Summary" section at the end of replies that modify files.
- Not a git repo; files were synced by checksum compare before every overwrite.
