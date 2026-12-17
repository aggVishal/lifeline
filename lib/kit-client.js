// Browser-side kit shared by the demo apps: live session chip, outage banner, toasts, dialogs,
// and a small JSON API wrapper that understands "blocked on backup sign-in" answers.
(function () {
  const BOOT = window.BOOT || {};
  const listeners = [];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');
  const initials = (s) => String(s || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

  const Kit = { session: null, esc, inr, BOOT };

  // ---------------- toasts ----------------
  let toastBox;
  Kit.toast = (msg, kind = 'ok') => {
    toastBox ||= Object.assign(document.body.appendChild(document.createElement('div')), { className: 'k-toasts', role: 'status' });
    const t = document.createElement('div');
    t.className = `k-toast ${kind}`;
    t.textContent = msg;
    toastBox.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 3800);
  };

  // ---------------- dialogs ----------------
  Kit.dialog = ({ title, body, actions = [], wide = false, onOpen }) => {
    const d = document.createElement('dialog');
    d.className = `k-dialog${wide ? ' wide' : ''}`;
    d.innerHTML = `<form method="dialog" class="k-dialog-inner">
      <header><h2>${esc(title)}</h2><button class="k-x" value="close" aria-label="Close">×</button></header>
      <div class="k-dialog-body">${body}</div>
      ${actions.length ? `<footer>${actions.map((a, i) => `<button type="button" data-i="${i}" class="k-btn ${a.kind || ''}">${esc(a.label)}</button>`).join('')}</footer>` : ''}
    </form>`;
    document.body.appendChild(d);
    const close = () => { d.close(); };
    d.addEventListener('close', () => d.remove());
    d.addEventListener('click', (e) => { if (e.target === d) close(); });
    d.querySelectorAll('footer [data-i]').forEach((b) => b.addEventListener('click', () => actions[b.dataset.i].onClick?.({ close, el: d, button: b })));
    d.showModal();
    onOpen?.({ close, el: d });
    return { close, el: d };
  };

  Kit.blocked = (message) => {
    const s = Kit.session || {};
    const back = s.mode === 'NORMAL' && s.lowAssurance;
    Kit.dialog({
      title: 'This needs your full sign-in',
      body: `<div class="k-blocked"><div class="k-blocked-icon" aria-hidden="true">🔒</div>
        <p>${esc(message)}</p>
        <p class="k-muted">You signed in with a one-time email code while our main sign-in service is unavailable. ${back ? 'It is working again now, so you can sign in fully.' : 'Everything else keeps working, and this unlocks as soon as it is back.'}</p></div>`,
      actions: back
        ? [{ label: 'Not now', kind: 'secondary', onClick: ({ close }) => close() }, { label: 'Sign in again', onClick: () => { location.href = '/relogin'; } }]
        : [{ label: 'OK', onClick: ({ close }) => close() }],
    });
  };

  // ---------------- API ----------------
  Kit.api = async (method, url, body) => {
    let r;
    try {
      r = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    } catch {
      Kit.toast('Can’t reach the server. Check your connection and try again.', 'bad');
      return { ok: false };
    }
    let data = {};
    try { data = await r.json(); } catch { /* empty */ }
    if (r.status === 401) { Kit.toast(data.message || 'Your session ended. Sign in again.', 'bad'); refresh(); return { ok: false, signedOut: true }; }
    if (r.status === 403 && data.blocked) { Kit.blocked(data.message); return { ok: false, blocked: true }; }
    if (!r.ok) { Kit.toast(data.error || 'That didn’t work. Try again.', 'bad'); return { ok: false }; }
    return { ok: true, data };
  };

  // ---------------- live session ----------------
  Kit.onSession = (fn) => { listeners.push(fn); if (Kit.session) fn(Kit.session, null); };
  let last = '';
  async function refresh() {
    try {
      const s = await (await fetch('/api/session', { cache: 'no-store', credentials: 'same-origin' })).json();
      const key = JSON.stringify(s);
      if (key === last) return;
      const prev = Kit.session;
      Kit.session = s; last = key;
      renderChrome(s, prev);
      listeners.forEach((fn) => fn(s, prev));
    } catch { /* server restarting; try again next tick */ }
  }
  Kit.refresh = refresh;

  function renderChrome(s, prev) {
    // Account chip
    document.querySelectorAll('[data-kit="account"]').forEach((el) => {
      if (!s.loggedIn) { el.innerHTML = '<a class="k-btn" href="/login">Sign in</a>'; return; }
      // The app looks the same however the customer signed in (PingOne or backup sign-in)
      // and whether or not PingOne is up: authentication details stay out of the UI.
      const stateTxt = 'Signed in';
      const cls = 'ok';
      el.innerHTML = `<button class="k-chip" aria-haspopup="true" aria-expanded="false">
          <span class="k-avatar">${esc(initials(s.name || s.email))}</span>
          <span class="k-chip-text"><span class="k-chip-name">${esc(s.name || s.email)}</span><span class="k-chip-state ${cls}"><i></i>${stateTxt}</span></span>
        </button>
        <div class="k-menu" hidden>
          <div class="k-menu-head"><b>${esc(s.name || '')}</b><span>${esc(s.email)}</span></div>
          <a class="k-btn secondary block" href="/logout">Sign out</a>
        </div>`;
      const btn = el.querySelector('.k-chip'); const menu = el.querySelector('.k-menu');
      btn.onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); };
      document.addEventListener('click', (e) => { if (!el.contains(e.target)) { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); } });
    });

    // No outage banners or toasts in the apps: only the sign-in page itself shows that a backup is in use.
    if (prev && prev.loggedIn && !s.loggedIn) Kit.toast('Your session ended. Sign in again.', 'bad');
  }

  // Demo footer: the other apps (to show single sign-on)
  function renderDemoNav() {
    document.querySelectorAll('[data-kit="demo-nav"]').forEach((el) => {
      const others = (BOOT.apps || []).filter((a) => a.name !== BOOT.app);
      el.innerHTML = `<span>Demo environment. The same sign-in also works at </span>${others.map((a) => `<a href="${esc(a.url)}">${esc(a.label)}</a>`).join(' and ')}.`;
    });
  }

  // Flash messages from redirects
  function flash() {
    const f = BOOT.flash;
    if (!f) return;
    if (f === 'signed_out') Kit.toast('You’re signed out.');
    else if (f === 'session_ended') Kit.toast('Your session ended. Sign in again.', 'bad');
    else if (f.startsWith('error:')) Kit.toast(`Sign-in didn’t complete: ${f.slice(6)}`, 'bad');
    history.replaceState(null, '', '/');
  }

  document.addEventListener('DOMContentLoaded', () => { renderDemoNav(); flash(); refresh(); setInterval(refresh, 3000); });
  window.Kit = Kit;
})();
