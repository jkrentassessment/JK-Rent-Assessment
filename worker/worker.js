// J&K Rent Assessment: Razorpay helper (Cloudflare Worker)
// Secrets to add in Cloudflare (Settings > Variables and Secrets):
//   RZP_KEY_ID      e.g. rzp_test_xxxxxxxx   (later rzp_live_...)
//   RZP_KEY_SECRET  the matching Key Secret (never put this in the app)
// Optional variable: AMOUNT_PAISE (default 1000 = Rs 10)
// Optional variable: FREE_UNTIL  = remote on/off switch for the Rs 10 payment in all installed apps
//   off  (or not set)  -> payment ON  (users pay Rs 10)
//   on                 -> payment OFF (Excel free) until you change it
//   2026-12-07         -> Excel free till the end of that day (India time), then payment turns ON by itself
//
// GET  /config                                         -> {free, until, label}
// POST /order   {ref}                                  -> {order_id, amount, currency, key_id}
// POST /verify  {order_id, payment_id, signature}      -> {ok:true, payment_id, amount} or {ok:false, error}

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

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function freeConfig(env) {
  const v = String(env.FREE_UNTIL || 'off').trim().toLowerCase();
  if (v === 'on' || v === 'yes' || v === 'free') return { ok: true, free: true, until: null, label: 'Excel reports are free for now' };
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return { ok: true, free: false };
  const end = Date.parse(`${m[1]}-${m[2]}-${m[3]}T23:59:59+05:30`);
  if (!(Date.now() < end)) return { ok: true, free: false };
  return { ok: true, free: true, until: new Date(end).toISOString(), label: `Excel reports free till ${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (req.method === 'GET' && url.pathname === '/config') return json(freeConfig(env));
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
