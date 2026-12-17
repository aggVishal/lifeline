// The sign-in page customers see while PingOne is down (served by the backup IdP).
// Three states: enter your email, enter the code, or "we can't send you a code".
import { esc, hidden } from '../lib/ui.js';

const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><rect x="4.5" y="10" width="15" height="11" rx="2.5" fill="currentColor"/><circle cx="12" cy="15.5" r="1.6" fill="#fff"/></svg>';

const CSS = `
:root{--ink:#16202B;--muted:#5A6573;--line:#D9DFE6;--bg:#EDF0F4;--card:#fff;--brand:#0E6B5C;--brand-2:#0A5248;--warn:#9A5B00;--warnbg:#FFF6E3;--bad:#B3261E;--badbg:#FDECEA}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:32px 16px;background:var(--bg);color:var(--ink);
  font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.wrap{width:100%;max-width:420px}
.card{background:var(--card);border-radius:18px;box-shadow:0 1px 2px rgba(22,32,43,.06),0 12px 40px rgba(22,32,43,.08);overflow:hidden}
.head{display:flex;align-items:center;gap:14px;padding:26px 28px 0}
.badge{width:44px;height:44px;border-radius:12px;background:var(--brand);color:#fff;display:grid;place-items:center;flex:none}
.badge svg{width:22px;height:22px}
.head h1{margin:0;font-size:20px;line-height:1.2;letter-spacing:-.01em}
.head p{margin:2px 0 0;color:var(--muted);font-size:14px}
.head p b{color:var(--ink);font-weight:600}
.notice{display:flex;gap:10px;align-items:flex-start;margin:20px 28px 0;padding:11px 13px;border-radius:10px;background:var(--warnbg);color:var(--warn);font-size:13.5px;line-height:1.45}
.notice i{flex:none;width:8px;height:8px;border-radius:50%;background:currentColor;margin-top:6px}
.body{padding:22px 28px 26px}
h2{margin:0 0 6px;font-size:18px}
.sub{margin:0 0 18px;color:var(--muted);font-size:14.5px}
.sub b{color:var(--ink)}
label{display:block;font-size:14px;font-weight:600;margin:0 0 6px}
input.text{width:100%;padding:12px 14px;border:1.5px solid var(--line);border-radius:10px;font:16px system-ui,-apple-system,sans-serif;color:var(--ink);background:#fff;transition:border-color .15s}
input.text:focus,.digits input:focus{outline:none;border-color:var(--brand);box-shadow:0 0 0 3px rgba(14,107,92,.15)}
.hint{margin:8px 0 0;font-size:13px;color:var(--muted)}
.spam{display:flex;gap:10px;align-items:flex-start;margin:-6px 0 18px;padding:10px 12px;border-radius:10px;background:#F1F4F7;color:var(--muted);font-size:13.5px;line-height:1.45}
.spam svg{flex:none;width:18px;height:18px;margin-top:1px;color:var(--brand)}.spam b{color:var(--ink);font-weight:600}
.btn{display:block;width:100%;margin-top:18px;padding:13px 16px;border:0;border-radius:10px;background:var(--brand);color:#fff;font:600 16px system-ui,-apple-system,sans-serif;cursor:pointer;text-align:center;text-decoration:none}
.btn:hover{background:var(--brand-2)}
.btn:focus-visible,.link:focus-visible{outline:3px solid rgba(14,107,92,.35);outline-offset:2px}
.btn[disabled]{opacity:.6;cursor:default}
.btn.secondary{background:#fff;color:var(--ink);border:1.5px solid var(--line)}
.error{display:flex;gap:8px;margin:14px 0 0;padding:10px 12px;border-radius:10px;background:var(--badbg);color:var(--bad);font-size:14px}
.digits{display:flex;gap:8px;justify-content:space-between}
.digits input{width:100%;max-width:52px;height:58px;text-align:center;font:600 24px ui-monospace,SFMono-Regular,Menlo,monospace;border:1.5px solid var(--line);border-radius:10px;color:var(--ink);background:#fff;caret-color:var(--brand)}
.digits input.filled{border-color:#9FB8B2}
.digits.shake{animation:shake .35s}@keyframes shake{25%{transform:translateX(-5px)}75%{transform:translateX(5px)}}
.row{display:flex;justify-content:center;align-items:center;gap:6px;margin:16px 0 0;font-size:14px;color:var(--muted)}
.link{background:none;border:0;padding:0;color:var(--brand);font:600 14px system-ui,-apple-system,sans-serif;cursor:pointer;text-decoration:none}
.link[disabled]{color:var(--muted);cursor:default;font-weight:500}
.who{display:flex;justify-content:space-between;gap:12px;margin:18px 0 0;padding-top:14px;border-top:1px solid var(--line);font-size:13px;color:var(--muted)}
.who span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.who .link{font-size:13px}
.foot{display:flex;justify-content:center;gap:6px;align-items:center;margin-top:16px;font-size:12.5px;color:var(--muted)}
.foot svg{width:13px;height:13px}
.icon-big{width:48px;height:48px;border-radius:50%;background:var(--badbg);color:var(--bad);display:grid;place-items:center;font-size:24px;font-weight:700;margin-bottom:12px}
@media(max-width:400px){.head,.body{padding-left:20px;padding-right:20px}.notice{margin-left:20px;margin-right:20px}.digits input{height:52px;font-size:21px}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;

const JS = `
(function(){
  var box=document.querySelector('.digits'); if(!box) return;
  var ins=[].slice.call(box.querySelectorAll('input')), code=document.getElementById('code'), form=box.closest('form');
  function sync(){ code.value=ins.map(function(i){return i.value}).join(''); ins.forEach(function(i){i.classList.toggle('filled',!!i.value)}); if(code.value.length===6){ form.querySelector('.btn').disabled=true; form.submit(); } }
  function fill(from,str){ str=str.replace(/\\D/g,''); for(var k=0;k<str.length&&from+k<6;k++) ins[from+k].value=str[k]; ins[Math.min(5,from+str.length)].focus(); sync(); }
  ins.forEach(function(inp,i){
    inp.addEventListener('input',function(){ var v=inp.value.replace(/\\D/g,''); if(v.length>1){ fill(i,v); return; } inp.value=v; if(v&&i<5) ins[i+1].focus(); sync(); });
    inp.addEventListener('keydown',function(e){ if(e.key==='Backspace'&&!inp.value&&i>0){ ins[i-1].focus(); ins[i-1].value=''; sync(); e.preventDefault(); } if(e.key==='ArrowLeft'&&i>0) ins[i-1].focus(); if(e.key==='ArrowRight'&&i<5) ins[i+1].focus(); });
    inp.addEventListener('paste',function(e){ e.preventDefault(); fill(i,(e.clipboardData||window.clipboardData).getData('text')); });
    inp.addEventListener('focus',function(){ inp.select(); });
  });
  ins[0].focus();
  var r=document.getElementById('resend'); if(r){ var left=30, t=document.getElementById('resendT');
    var tick=setInterval(function(){ left--; if(left<=0){ clearInterval(tick); r.disabled=false; t.textContent=''; } else t.textContent=' in 0:'+String(left).padStart(2,'0'); },1000); }
})();
`;

export function createBackupLoginPage({ appLabels = {}, codeMinutes = 5 } = {}) {
  return function render({ params, step = 'start', email = '', error = '', sentTo = null, refused = false, denied = false }) {
    const app = appLabels[params.client_id];
    const restartUrl = `/authorize?${new URLSearchParams(params).toString()}`;
    let body;

    if (denied) {
      body = `<div class="body">
        <div class="icon-big" aria-hidden="true">!</div>
        <h2>You don’t have access to ${esc(app || 'this app')}</h2>
        <p class="sub">The account <b>${esc(email)}</b> isn’t set up to use ${esc(app || 'this app')}. If you think this is a mistake, contact the ${esc(app || 'app')} support team.</p>
        <a class="btn secondary" href="${esc(restartUrl)}&prompt=login">Sign in with a different email</a>
      </div>`;
    } else if (refused) {
      body = `<div class="body">
        <div class="icon-big" aria-hidden="true">!</div>
        <h2>We can’t send you a code right now</h2>
        <p class="sub">${esc(error)}</p>
        <p class="sub">Signing in as <b>${esc(email)}</b>.</p>
        <a class="btn secondary" href="${esc(restartUrl)}">Use a different email</a>
      </div>`;
    } else if (step === 'code') {
      // Same words whether or not the email has an account, so the page reveals nothing.
      body = `<div class="body">
        <h2>Check your backup email</h2>
        <p class="sub">If <b>${esc(email)}</b> has an account with us, we’ve sent a 6-digit code to the backup email saved on it. It expires in ${codeMinutes} minutes.</p>
        <p class="spam"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5h18v11H3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="m3.5 7 8.5 6.5L20.5 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span>Not in your inbox? Check your <b>spam</b> or <b>junk</b> folder. Codes from our backup sign-in can land there.</span></p>
        <form method="post" action="/otp/verify" autocomplete="off">${hidden({ ...params, email })}
          <input type="hidden" name="code" id="code" value="">
          <fieldset style="border:0;padding:0;margin:0"><legend style="position:absolute;left:-9999px">Enter the 6-digit code</legend>
          <div class="digits${error ? ' shake' : ''}">
            ${[0, 1, 2, 3, 4, 5].map((i) => `<input inputmode="numeric" pattern="[0-9]*" maxlength="6" aria-label="Digit ${i + 1}"${i === 0 ? ' autocomplete="one-time-code"' : ''}>`).join('')}
          </div></fieldset>
          <noscript><label for="codeNoJs" style="margin-top:12px">Code</label><input class="text" id="codeNoJs" name="code" inputmode="numeric" maxlength="6"></noscript>
          ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ''}
          <button class="btn" type="submit">Verify and continue</button>
        </form>
        <form class="row" method="post" action="/otp/send">${hidden({ ...params, email })}<span>Checked spam too?</span><button class="link" id="resend" disabled>Resend code<span id="resendT"> in 0:30</span></button></form>
        <p class="who"><span>Signing in as ${esc(email)}</span><a class="link" href="${esc(restartUrl)}">Change</a></p>
      </div>`;
    } else {
      body = `<div class="body">
        <form method="post" action="/otp/send">${hidden(params)}
          <label for="email">Email you sign in with</label>
          <input class="text" id="email" type="email" name="email" value="${esc(email)}" autocomplete="username" required autofocus>
          <p class="hint">We’ll send a one-time code to the backup email saved on your account, not to this address.</p>
          ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ''}
          <button class="btn" type="submit">Send code</button>
        </form>
      </div>`;
    }

    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in${app ? ` to ${esc(app)}` : ''}</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#0E6B5C"/><path d="M11 14v-3a5 5 0 0 1 10 0v3" fill="none" stroke="#fff" stroke-width="2.4"/><rect x="8" y="14" width="16" height="12" rx="3" fill="#fff"/></svg>')}">
<style>${CSS}</style></head><body>
<main class="wrap">
  <div class="card">
    <div class="head"><div class="badge">${LOCK}</div><div><h1>Sign in</h1><p>${app ? `to continue to <b>${esc(app)}</b>` : 'to continue'}</p></div></div>
    <div class="notice" role="status"><i></i><span>Our usual sign-in is temporarily unavailable. You can still sign in safely with a one-time code.</span></div>
    ${body}
  </div>
  <p class="foot">${LOCK}<span>Codes expire after ${codeMinutes} minutes and work only once.</span></p>
</main>
<script>${JS}</script></body></html>`;
  };
}
