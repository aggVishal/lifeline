// Shared HTML shell and helpers for every service's pages.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const hidden = (obj) => Object.entries(obj)
  .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('\n');

export const FAVICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#0b1a12"/><path d="M3 17h7l2.5-6 4 12 3-9 2 3H29" fill="none" stroke="#3dff8f" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>');

const CSS = `
:root{--bg:#f6f7f9;--card:#fff;--ink:#16181d;--muted:#5b6270;--line:#e3e6eb;--accent:#2f5bea;--ok:#13804b;--okbg:#e6f6ee;--bad:#c0262d;--badbg:#fdecec;--warn:#9a5b00;--warnbg:#fff4e0}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--ink)}
header{background:var(--card);border-bottom:1px solid var(--line);padding:14px 24px;display:flex;align-items:center;gap:12px}
header .brand{font-weight:700;font-size:17px}header .tag{color:var(--muted);font-size:13px}header .right{margin-left:auto;display:flex;gap:10px;align-items:center}
main{max-width:1040px;margin:24px auto;padding:0 20px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:18px 20px;margin-bottom:16px}
.narrow{max-width:420px;margin:60px auto}
h1{font-size:22px;margin:0 0 6px}h2{font-size:16px;margin:0 0 12px}
.muted{color:var(--muted)}.small{font-size:13px}
label{display:block;font-size:13px;color:var(--muted);margin:10px 0 4px}
input[type=email],input[type=password],input[type=text]{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;font-size:15px}
button,.btn{display:inline-block;background:var(--accent);color:#fff;border:0;border-radius:8px;padding:9px 16px;font-size:14px;font-weight:600;cursor:pointer;text-decoration:none}
button.ghost,.btn.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}
button.danger{background:var(--bad)}button.okb{background:var(--ok)}
.pill{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:.02em}
.pill.ok{background:var(--okbg);color:var(--ok)}.pill.bad{background:var(--badbg);color:var(--bad)}.pill.warn{background:var(--warnbg);color:var(--warn)}.pill.info{background:#e9efff;color:var(--accent)}
.banner{padding:12px 16px;border-radius:8px;margin-bottom:16px;font-weight:500}
.banner.bad{background:var(--badbg);color:var(--bad)}.banner.warn{background:var(--warnbg);color:var(--warn)}.banner.ok{background:var(--okbg);color:var(--ok)}
.grid{display:grid;gap:16px}.g3{grid-template-columns:repeat(3,1fr)}.g4{grid-template-columns:repeat(4,1fr)}
@media(max-width:800px){.g3,.g4{grid-template-columns:1fr 1fr}}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}th{color:var(--muted);font-weight:600}
code{background:#eef0f4;padding:1px 6px;border-radius:5px;font-size:13px}
.stat{font-size:28px;font-weight:700}.stat-label{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
`;

export function page(title, body, { brand = title, tag = '', right = '', accent } = {}) {
  const style = accent ? `<style>:root{--accent:${accent}}</style>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><link rel="icon" href="${FAVICON}"><style>${CSS}</style>${style}</head><body>
<header><span class="brand">${esc(brand)}</span><span class="tag">${esc(tag)}</span><div class="right">${right}</div></header>
<main>${body}</main></body></html>`;
}
