# Lifeline: identity continuity for PingOne

When PingOne is down, customers can't sign in, and anyone whose token needs refreshing gets logged out. Lifeline keeps them online:

1. **Customers already signed in stay signed in.** Apps keep the session alive (grace mode) when the IdP can't be reached, while still logging people out when the IdP *revokes* a token.
2. **New sign-ins go to a backup IdP.** It knows the same customers (same IDs, plus their groups from the backup directory) and emails a one-time code to each customer's **backup email** over SMTP (for example a Gmail account). Single sign-on works there too.
3. **The apps can't tell the difference.** They look and behave exactly the same whether the customer signed in through PingOne or the backup server, and whether PingOne is up or down. Only the sign-in page shows that a backup is in use. Apps place no extra limits on customers who signed in with a code. Sessions are still marked `acr=continuity`, so an app could add limits later if it wanted to.
4. **Only known customers can sign in during an outage.** A code is sent only to people in the backup directory, at the backup email on file. Any other email gets nothing, and the page looks the same either way, so it can't be used to find out who has an account.
5. **Failover is your choice: automatic or approved.** With the dashboard's **Automatic failover** switch on, Lifeline moves sign-ins to the backup servers as soon as PingOne fails its health checks. With it off (the default), it raises an alert and waits for the tech team to click **Switch to backup servers**. Failback is always automatic once PingOne is stable. Everything is shown live on a patient-monitor style dashboard.

No dependencies: plain Node.js 20+, nothing to `npm install`.

## What runs

| Service | URL | What it is |
|---|---|---|
| Saffron Market | http://localhost:3000 | Grocery delivery: search, basket and checkout, orders, refund account |
| Kestrel Bank | http://localhost:3001 | Online banking: balance, spending chart, transactions, send money, payees |
| Nimbus Fibre | http://localhost:3002 | Broadband help centre: speed test, help articles, ticket chat, contact email |
| Control plane | http://localhost:4000 | Health monitor, failover, login router, live dashboard |
| Backup IdP | http://localhost:4200 | Takes over sign-in in an outage. Offline code log at `/outbox` when no notification API is set |
| Mock PingOne | http://localhost:4100 | Only in offline mode, as a stand-in for PingOne |

## Quick start (offline, no PingOne needed)

```bash
npm run demo:offline   # all services with the built-in mock PingOne
npm test               # email checks + the full outage story with the mock
```
Demo customers: `priya@example.com`, `arjun@example.com`, `meera@example.com`. Password: `Password123!`

## Connect your PingOne environment

### 1. Create a Worker app (once, in the PingOne admin console)
1. **Applications → Applications → +** → name it `Lifeline setup` → type **Worker** → Save.
2. Turn the app's **enabled toggle on**.
3. **Roles** tab → grant **Client Application Developer** and **Identity Data Admin**, both scoped to *this environment only*.
4. **Configuration** tab → copy the **Client ID** and **Client Secret**.

### 2. Fill in `.env`
```bash
cp .env.example .env
```
Open `.env` and paste the Worker client ID and secret. Your domain, environment ID and population ID are already filled in. Keep `.env` private: it's git-ignored. Don't paste it into chat.

### 3. Create the demo apps
```bash
npm run pingone:setup --  --dry-run   # optional: see what will change
npm run pingone:setup                 # creates/updates the 3 OIDC apps, writes their secrets to .env
```
This creates **Saffron Market**, **Kestrel Bank** and **Nimbus Fibre** as OIDC Web Apps with these settings:
- Authorization Code and Refresh Token grants
- Client Secret Basic
- redirect URIs `http://localhost:300x/callback`
- sign-off URIs
- `profile` and `email` scopes

Running it again updates the apps instead of duplicating them. Apps created under the earlier names (Lifeline Store, Bank, Support) are renamed, not duplicated.

### 4. Create the demo users
In **Directory → Users**, add `priya@example.com` and `arjun@example.com` (or set `DEMO_USERS` in `.env` to your own list). Put them in your population, give each a **password**, and make sure they're **enabled**.

### 5. Check, then start
```bash
npm run pingone:check   # checks everything and tells you exactly what to fix
npm start
```

The check covers:
- discovery for your domain
- the Worker token
- the population
- each app's settings and client secret
- the scope grants
- that each demo user exists

> **If PingOne rejects the `http://localhost` redirect URIs**, run the apps behind an HTTPS tunnel. Set `STORE_URL`, `BANK_URL` and `SUPPORT_URL` in `.env` to the tunnel addresses, then run `pingone:setup` again.

## Backup directory and sign-in codes

**`directory/backup-directory.js`** lists the customers, groups and app access the backup sign-in uses.

**App access:** each group lists the apps it unlocks (`store`, `bank`, `support`). During an outage, a customer can only sign in to an app if one of their groups is linked to it. Otherwise they see "You don't have access to …". This is checked when they enter their code, when single sign-on carries them into another app, and on every token refresh, so removing someone from a group (and restarting) ends their access within about a minute. To match it in normal operation, give the same groups access to each app in PingOne (**Applications → your app → Access**).

For each customer it holds:
- `email`: what they sign in with (same as in PingOne)
- `backupEmail`: where the one-time code goes during an outage
- `groups`: decide which apps they can use, and are added to the backup ID token as a `groups` claim

Replace the `@example.com` backup emails with inboxes you can open during the demo. With Gmail, `yourname+priya@gmail.com` and so on all arrive in one inbox. If a customer has no backup email, `NO_BACKUP_EMAIL` decides: `'deny'` (default) refuses sign-in, `'primary'` sends the code to their sign-in email instead.

**Codes are sent by email over SMTP** (`lib/smtp.js`, no dependencies). Any mailbox with SMTP access works:

| Provider | `SMTP_HOST` | `SMTP_PORT` | `SMTP_USER` / `SMTP_PASS` |
|---|---|---|---|
| Gmail | smtp.gmail.com | 465 | your Gmail address / a 16-character **app password** |
| Google Workspace | smtp.gmail.com | 465 | work address / app password (your admin must allow them) |
| Outlook / Microsoft 365 | smtp.office365.com | 587 | address / password (SMTP AUTH must be enabled for the mailbox) |
| Zoho Mail (India) | smtp.zoho.in | 465 | address / app-specific password |
| SendGrid | smtp.sendgrid.net | 587 | `apikey` / your API key |
| Amazon SES (Mumbai) | email-smtp.ap-south-1.amazonaws.com | 587 | SES SMTP username / password |

Port 465 uses TLS from the start; 587 upgrades with STARTTLS. The sender (`MAIL_FROM_EMAIL`) must be the mailbox you log in with, or an alias it is allowed to send as.

**Gmail setup, step by step:**
1. Use a dedicated Gmail account for sending (for example `yourteam.signin@gmail.com`) rather than your personal one.
2. Turn on **2-Step Verification** for it (Google Account → Security).
3. Go to **myaccount.google.com/apppasswords**, create an app password named `Lifeline`, and copy the 16 characters.
4. In `.env`, set:
   - `SMTP_HOST=smtp.gmail.com` and `SMTP_PORT=465`
   - `SMTP_USER=` and `MAIL_FROM_EMAIL=` both set to that Gmail address
   - `SMTP_PASS=` set to the app password (without spaces)
5. Run `npm run mail:test -- you@example.com`. A test sign-in email should arrive within seconds; check spam the first time.
6. When the backup emails in the directory are real, run `npm run mail:test -- --directory` to send a test to every one of them.

**`notifications/sign-in-code.js`** is the sender template: sender name, subject, and the text and HTML email. Without `SMTP_HOST`, codes are only printed in the terminal and shown in the offline code log, for offline demos. `node test/smtp-test.js` checks the SMTP sender against a stand-in mail server.

(An HTTP notification API protected by OIDC client credentials is also supported: set `NOTIFY_SEND_URL` and the `NOTIFY_*` settings instead of `SMTP_HOST`.)

## Demo script (about 4 minutes)

Two customers: **Priya** (access to all three apps) and **Arjun** (Kestrel Bank and Nimbus Fibre only). Windows: the dashboard, Saffron Market, and a private window for Arjun.

1. **Saffron Market:** sign in as Priya on PingOne and fill a basket. Open **Kestrel Bank** from the footer and click Sign in: no password needed the second time (single sign-on).
2. **Dashboard:** heartbeats are green. Click **Pull the plug on Ping**. The trace flatlines.
   - With **Automatic failover** off, an amber alert asks the tech team to approve. Click **Switch to backup servers**, or flip the switch on, which also switches straight away.
   - With it on, Lifeline fails over by itself within seconds.
3. **Saffron Market:** nothing changes for Priya. She stays signed in and checks out. The customers line on the dashboard turns amber but keeps going.
4. **Private window, Kestrel Bank:** Arjun clicks Sign in and lands on the backup sign-in page. He enters `arjun@example.com`, and the code arrives at his **backup email**. He's in, and the bank looks exactly as it would with PingOne.
5. **Arjun opens Nimbus Fibre** from the footer: single sign-on takes him straight in.
6. **Arjun opens Saffron Market:** "You don't have access to Saffron Market". His groups in the backup directory don't include it, so app access is enforced even while PingOne is down.
7. Try a random email on the backup page: same "check your backup email" screen, but nothing is sent (the dashboard counts it under **Unknown emails refused**).
8. **Dashboard:** click **Restore Ping**. After the stable period it fails back, and Priya's session recovers by itself. Point at the counters and the event log (including the red `access_denied` for Arjun).

With real PingOne, "pull the plug" cuts Lifeline's connection to PingOne, the same thing a real outage would do. PingOne itself keeps running.

## How it works

```
                 ┌──────────────────────────────────────────┐
                 │          CONTROL PLANE  :4000            │
                 │  health checks ─▶ mode NORMAL / OUTAGE   │
                 │  chaos switch · user sync · dashboard    │
                 └───────┬──────────────────────┬───────────┘
                         │ mode                 │ profile sync (same IDs)
                         ▼                      ▼
 Customer ─▶ /route/login (on control plane) ─┬─▶ PingOne          (NORMAL)
                                              └─▶ Backup IdP :4200 (OUTAGE, email code)

 Apps (Saffron :3000, Kestrel :3001, Nimbus :3002) embed lib/lifeline-client.js:
   • trust both issuers; signing keys cached on disk
   • IdP unreachable → keep session alive (grace) · IdP says "revoked" → log out
   • backup sessions are marked acr=continuity (no extra limits applied)
```

| File | Role |
|---|---|
| `services/control-plane.js` | Health monitor, failover/failback, login router, back-channel proxy with chaos switch, sync, reconciliation |
| `services/dashboard.html` | The live monitor: PingOne heartbeat, customers-online trace, vitals, live tab icon |
| `services/backup-idp.js` | Backup OIDC provider: one-time codes to backup emails (directory customers only), groups claim, SSO |
| `directory/backup-directory.js` | **Backup directory**: customers, backup emails, groups |
| `notifications/sign-in-code.js` | **Sender template**: sender name, subject, text and HTML email |
| `lib/notifier.js`, `lib/smtp.js` | Sends the codes by SMTP (or an optional HTTP notification API) |
| `scripts/mail-test.js` | `npm run mail:test`: send a test email with your settings |
| `services/mock-ping.js` | Offline stand-in for PingOne |
| `services/primary-adapters.js` | Talks to PingOne's Management API (or the mock) to list and create customers |
| `services/shop-app.js`, `bank-app.js`, `support-app.js` | Saffron Market, Kestrel Bank and Nimbus Fibre (server API and page) |
| `lib/demo-app-kit.js` | Shared server side for the demo apps: sign-in, sign-out, sessions, JSON API helpers |
| `lib/kit-client.js`, `lib/kit.css` | Shared browser side: account chip, toasts, dialogs |
| `lib/lifeline-client.js` | **The SDK apps embed**: dual-issuer trust, grace mode, assurance level |
| `lib/oidc-idp.js` | Minimal OIDC provider used by the mock and the backup |
| `scripts/pingone-setup.js`, `pingone-check.js` | Create and verify the PingOne apps |
| `test/e2e.js` | Automated end-to-end test of the whole story |

## Settings (`.env` or environment)

| Variable | Default | Meaning |
|---|---|---|
| `PRIMARY` | mock | `pingone` to use your environment (setup sets this) |
| `PINGONE_DOMAIN` | pingone.com | Base domain; auth is `auth.<domain>`, API is `api.<domain>` |
| `PROBE_MS` | 3000 | Health check interval |
| `FAIL_THRESHOLD` | 3 | Consecutive failed checks before failover |
| `FAILBACK_STABLE_MS` | 15000 | How long PingOne must be healthy before failback |
| `FAILOVER_POLICY` | approval | Starting value of the Automatic failover switch (`automatic` or `approval`); after that the dashboard setting is remembered |
| `APPROVAL_TIMEOUT_MS` | 0 | In approval mode, fail over anyway if nobody approves within this time (0 = always wait) |
| `GRACE_MS` | 4 h | Longest a session is kept alive during an outage |
| `SMTP_*`, `MAIL_FROM_*` | unset | Mail server for sign-in codes (see `.env.example`) |
| `ADMIN_KEY` | dev-admin-key | Key for the IdPs' admin APIs. **Change it** outside a demo |

## Known limitations (be upfront about these with judges)

- **The control plane must itself be highly available,** since it hosts the login router. In production, run it at the edge or as several replicas. Apps already keep sessions alive on their own if it's down.
- **Passwords stay with PingOne.** The backup can't check them, so it uses a separate channel: a code sent to the backup email on file.
- **The backup directory lives in code** for the prototype. In production it would be a replicated database kept in sync with PingOne, so backup emails and groups stay current.
- **No sign-ups during an outage.** Only customers already in the backup directory can sign in. New customers wait until PingOne is back.
- **No rate limiting yet.** Codes lock after 5 wrong tries, but a production version should also limit how often one email or IP can request codes.
- **Demo-grade storage and APIs:** JSON files, in-memory sessions, a demo inbox and an unauthenticated dashboard.
- **Health checks run from one place.** Production should check from several locations.
