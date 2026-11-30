// J&K Rent Assessment: Razorpay helper (Cloudflare Worker)
// Secrets to add in Cloudflare (Settings > Variables and Secrets):
//   RZP_KEY_ID      e.g. rzp_test_xxxxxxxx   (later rzp_live_...)
//   RZP_KEY_SECRET  the matching Key Secret (never put this in the app)
// Optional variable: AMOUNT_PAISE (default 1000 = Rs 10)
//
// POST /order   {ref}                                  -> {order_id, amount, currency, key_id}
// POST /verify  {order_id, payment_id, signature}      -> {ok:true, payment_id, amount} or {ok:false, error}
//
// Usage counter (anonymous counts only, no names or case data):
//   D1 database binding:  DB          (Settings > Bindings > D1 database, variable name DB)
//   Secret:               STATS_KEY   (any password you choose)
// POST /hit     {ev, p, id}                            -> counts one event
// GET  /stats?key=STATS_KEY                            -> private stats page

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...CORS } });

async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const rzp = (env, path, init = {}) => fetch('https://api.razorpay.com/v1' + path, {
  ...init,
  headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + btoa(env.RZP_KEY_ID + ':' + env.RZP_KEY_SECRET), ...(init.headers || {}) },
});

// ---------- usage counter ----------
const EVENTS = { visit: 'Website page views', apk: 'Android download clicks', open: 'App opens', case: 'New valuations', xlsx: 'Excel reports', paid: 'Paid reports' };
const PLATFORMS = ['site', 'android', 'ios', 'desktop', 'mobileweb'];
const PNAME = { site: 'Website', android: 'Android app', ios: 'iPhone', desktop: 'Desktop', mobileweb: 'Phone browser' };
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // India date
let ready = false;
async function initDb(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS ev (day TEXT, ev TEXT, p TEXT, n INTEGER, PRIMARY KEY (day, ev, p))'),
    db.prepare('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, p TEXT, first TEXT, last TEXT)'),
  ]);
  ready = true;
}
async function hit(req, env) {
  if (!env.DB) return json({ ok: false, error: 'Counter not set up' }, 200);
  let b = {};
  try { b = JSON.parse(await req.text()); } catch (e) { return json({ ok: false }, 400); }
  const ev = String(b.ev || ''), p = String(b.p || ''), id = String(b.id || '');
  if (!EVENTS[ev] || !PLATFORMS.includes(p) || !/^[a-z0-9]{8,32}$/.test(id)) return json({ ok: false }, 400);
  const d = today();
  await initDb(env.DB);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO ev (day, ev, p, n) VALUES (?, ?, ?, 1) ON CONFLICT (day, ev, p) DO UPDATE SET n = n + 1').bind(d, ev, p),
    env.DB.prepare('INSERT INTO users (id, p, first, last) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET last = excluded.last').bind(id, p, d, d),
  ]);
  return json({ ok: true });
}
const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function stats(url, env) {
  const page = (body, status = 200) => new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>JK Rent Assessment – usage</title><style>body{font-family:system-ui,sans-serif;margin:0;background:#f6f2ea;color:#1a2321}header{background:#0f4a44;color:#fff;padding:18px 20px}h1{margin:0;font-size:20px}main{padding:16px 20px;max-width:900px}.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}.c{background:#fff;border:1px solid #e3ddd0;border-radius:12px;padding:12px}.c b{display:block;font-size:26px;color:#0f4a44}.c span{font-size:13px;color:#555}h2{font-size:16px;margin:22px 0 8px}.t{overflow-x:auto}table{border-collapse:collapse;background:#fff;font-size:14px;width:100%}th,td{border:1px solid #e3ddd0;padding:6px 8px;text-align:right}th:first-child,td:first-child{text-align:left}th{background:#eef4f2}</style></head><body><header><h1>JK Rent Assessment – usage</h1></header><main>${body}</main></body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (!env.STATS_KEY || url.searchParams.get('key') !== env.STATS_KEY) return page('<p>Not allowed. Open this page with <b>?key=</b> followed by your STATS_KEY.</p>', 403);
  if (!env.DB) return page('<p>The D1 database is not connected yet (binding name <b>DB</b>).</p>');
  await initDb(env.DB);
  const d = today();
  const since = (n) => new Date(Date.now() + 5.5 * 3600e3 - n * 864e5).toISOString().slice(0, 10);
  const [tot, users, act7, act30, daily] = await Promise.all([
    env.DB.prepare('SELECT ev, p, SUM(n) n FROM ev GROUP BY ev, p').all(),
    env.DB.prepare('SELECT p, COUNT(*) n FROM users GROUP BY p').all(),
    env.DB.prepare('SELECT p, COUNT(*) n FROM users WHERE last >= ? GROUP BY p').bind(since(6)).all(),
    env.DB.prepare('SELECT p, COUNT(*) n FROM users WHERE last >= ? GROUP BY p').bind(since(29)).all(),
    env.DB.prepare('SELECT day, ev, SUM(n) n FROM ev WHERE day >= ? GROUP BY day, ev ORDER BY day DESC').bind(since(13)).all(),
  ]);
  const T = {}; for (const r of tot.results) T[r.ev + '|' + r.p] = r.n;
  const sumEv = (e) => tot.results.filter((r) => r.ev === e).reduce((a, r) => a + r.n, 0);
  const U = (rows, p) => (rows.results.find((r) => r.p === p) || { n: 0 }).n;
  const appP = ['android', 'ios', 'desktop', 'mobileweb'];
  const appUsers = appP.reduce((a, p) => a + U(users, p), 0);
  const card = (n, label) => `<div class="c"><b>${Number(n).toLocaleString('en-IN')}</b><span>${esc(label)}</span></div>`;
  let h = `<p style="color:#555;font-size:13px">Counts since the counter was switched on. Today (India): ${d}.</p><div class="cards">`
    + card(U(users, 'site'), 'Website visitors') + card(sumEv('visit'), 'Website page views') + card(sumEv('apk'), 'Android download clicks')
    + card(appUsers, 'App users (all devices)') + card(appP.reduce((a, p) => a + U(act7, p), 0), 'Active users, last 7 days')
    + card(sumEv('case'), 'Valuations created') + card(sumEv('xlsx'), 'Excel reports') + card(sumEv('paid'), 'Paid reports') + '</div>';
  h += '<h2>By device</h2><div class="t"><table><tr><th>Device</th><th>Users</th><th>Active 7 days</th><th>Active 30 days</th><th>App opens</th><th>Valuations</th><th>Excel reports</th><th>Paid</th></tr>'
    + appP.map((p) => `<tr><td>${PNAME[p]}</td><td>${U(users, p)}</td><td>${U(act7, p)}</td><td>${U(act30, p)}</td><td>${T['open|' + p] || 0}</td><td>${T['case|' + p] || 0}</td><td>${T['xlsx|' + p] || 0}</td><td>${T['paid|' + p] || 0}</td></tr>`).join('') + '</table></div>';
  const days = [...new Set(daily.results.map((r) => r.day))];
  const D = {}; for (const r of daily.results) D[r.day + '|' + r.ev] = r.n;
  h += '<h2>Last 14 days</h2><div class="t"><table><tr><th>Date</th>' + Object.values(EVENTS).map((x) => `<th>${x}</th>`).join('') + '</tr>'
    + (days.length ? days.map((dd) => `<tr><td>${dd}</td>` + Object.keys(EVENTS).map((e) => `<td>${D[dd + '|' + e] || 0}</td>`).join('') + '</tr>').join('') : '<tr><td colspan="7">No data yet</td></tr>') + '</table></div>';
  return page(h);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (req.method === 'POST' && url.pathname === '/hit') { try { return await hit(req, env); } catch (e) { return json({ ok: false }, 200); } }
    if (req.method === 'GET' && url.pathname === '/stats') { try { return await stats(url, env); } catch (e) { return new Response('Stats error: ' + e.message, { status: 500 }); } }
    if (!env.RZP_KEY_ID || !env.RZP_KEY_SECRET) return json({ ok: false, error: 'Server keys not configured' }, 500);
    if (req.method === 'GET' && url.pathname === '/') return json({ ok: true, service: 'jk-rent-assessment', mode: env.RZP_KEY_ID.startsWith('rzp_live_') ? 'live' : 'test' });

    let body = {};
    try { body = await req.json(); } catch (e) { return json({ ok: false, error: 'Bad request' }, 400); }

    if (req.method === 'POST' && url.pathname === '/order') {
      const amount = parseInt(env.AMOUNT_PAISE || '1000', 10);
      const ref = String(body.ref || '').replace(/[^\w\-]/g, '').slice(0, 30) || 'JKRA';
      const r = await rzp(env, '/orders', { method: 'POST', body: JSON.stringify({ amount, currency: 'INR', receipt: ref, notes: { app: 'J&K Rent Assessment', ref } }) });
      const o = await r.json();
      if (!r.ok) return json({ ok: false, error: (o.error && o.error.description) || 'Could not create order' }, 502);
      return json({ ok: true, order_id: o.id, amount: o.amount, currency: o.currency, key_id: env.RZP_KEY_ID });
    }

    if (req.method === 'POST' && url.pathname === '/verify') {
      const { order_id, payment_id, signature } = body;
      if (!order_id || !payment_id || !signature) return json({ ok: false, error: 'Missing fields' }, 400);
      const expected = await hmacHex(env.RZP_KEY_SECRET, order_id + '|' + payment_id);
      if (!safeEqual(expected, signature)) return json({ ok: false, error: 'Signature mismatch' }, 400);
      // double-check with Razorpay that the payment really belongs to this order and is paid
      const r = await rzp(env, '/payments/' + encodeURIComponent(payment_id));
      const p = await r.json();
      if (!r.ok || p.order_id !== order_id || !['captured', 'authorized'].includes(p.status)) return json({ ok: false, error: 'Payment not confirmed' }, 400);
      return json({ ok: true, payment_id, amount: p.amount, status: p.status });
    }
    return json({ ok: false, error: 'Not found' }, 404);
  },
};
