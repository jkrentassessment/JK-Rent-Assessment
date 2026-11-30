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
// GET  /admin                                          -> management dashboard (sign in with STATS_KEY)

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
async function apiStats(url, req, env) {
  if (!env.STATS_KEY || req.headers.get('X-Key') !== env.STATS_KEY) return json({ ok: false, error: 'Not allowed' }, 403);
  const days = Math.min(365, Math.max(1, parseInt(url.searchParams.get('days') || '30', 10) || 30));
  const nowIST = Date.now() + 5.5 * 3600e3;
  const dayList = []; for (let i = days - 1; i >= 0; i--) dayList.push(new Date(nowIST - i * 864e5).toISOString().slice(0, 10));
  const from = dayList[0];
  const out = { ok: true, days: dayList, daily: {}, users: { site: 0, app: 0 }, active: 0, devices: [], payDaily: {}, payTotal: 0, payCount: 0, payments: [],
    status: { mode: env.RZP_KEY_ID ? (env.RZP_KEY_ID.startsWith('rzp_live_') ? 'live' : 'test') : 'none', amount: parseInt(env.AMOUNT_PAISE || '1000', 10), offerOn: Date.now() < Date.parse('2026-12-07T23:59:59+05:30'), today: today(), since: null } };
  if (env.DB) {
    await initDb(env.DB);
    const [ev, us, act, tot, first] = await Promise.all([
      env.DB.prepare('SELECT day, ev, SUM(n) n FROM ev WHERE day >= ? GROUP BY day, ev').bind(from).all(),
      env.DB.prepare('SELECT p, COUNT(*) n FROM users GROUP BY p').all(),
      env.DB.prepare('SELECT p, COUNT(*) n FROM users WHERE last >= ? GROUP BY p').bind(from).all(),
      env.DB.prepare('SELECT ev, p, SUM(n) n FROM ev GROUP BY ev, p').all(),
      env.DB.prepare('SELECT MIN(day) d FROM ev').all(),
    ]);
    for (const r of ev.results) (out.daily[r.day] = out.daily[r.day] || {})[r.ev] = r.n;
    const U = (rows, p) => (rows.results.find((r) => r.p === p) || { n: 0 }).n;
    const T = (e, p) => (tot.results.find((r) => r.ev === e && r.p === p) || { n: 0 }).n;
    const appP = ['android', 'ios', 'desktop', 'mobileweb'];
    out.users.site = U(us, 'site');
    out.users.app = appP.reduce((a, p) => a + U(us, p), 0);
    out.active = appP.reduce((a, p) => a + U(act, p), 0);
    out.devices = appP.map((p) => ({ name: PNAME[p], users: U(us, p), active: U(act, p), open: T('open', p), case: T('case', p), xlsx: T('xlsx', p) }));
    out.status.since = first.results[0] && first.results[0].d;
  }
  if (env.RZP_KEY_ID && env.RZP_KEY_SECRET) {
    try {
      const fromTs = Math.floor((Date.parse(from + 'T00:00:00+05:30')) / 1000);
      const r = await rzp(env, '/payments?count=100&from=' + fromTs);
      const j = await r.json();
      if (!r.ok) throw new Error((j.error && j.error.description) || 'Razorpay error');
      const items = j.items || [];
      for (const p of items) {
        const d = new Date(p.created_at * 1000 + 5.5 * 3600e3).toISOString().slice(0, 10);
        if (p.status === 'captured') { out.payDaily[d] = (out.payDaily[d] || 0) + p.amount; out.payTotal += p.amount; out.payCount++; }
      }
      out.payments = items.slice(0, 20).map((p) => ({ date: new Date(p.created_at * 1000 + 5.5 * 3600e3).toISOString().slice(0, 16).replace('T', ' '), amount: p.amount, method: p.method || '', status: p.status, ref: (p.notes && p.notes.ref) || '', id: p.id }));
    } catch (e) { out.payError = 'Could not load payments: ' + e.message; }
  }
  return json(out);
}
const ADMIN_HTML = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex\">\n<title>JK Rent Assessment – Management</title>\n<style>\n:root{--bg:#f4f1ea;--card:#fff;--ink:#17211f;--mut:#5b6663;--line:#e4ded2;--brand:#0f4a44;--g:#008a78;--o:#b5731a}\n*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--ink)}\nheader{background:var(--brand);color:#fff;padding:14px 20px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}\nheader h1{font-size:18px;margin:0;flex:1;min-width:200px}header small{display:block;font-weight:400;color:#cfe3dd;font-size:12px}\nheader button{background:#ffffff1f;color:#fff;border:1px solid #ffffff40;border-radius:8px;padding:8px 12px;font:inherit;font-size:13px;cursor:pointer}\nmain{max-width:1180px;margin:0 auto;padding:18px 16px 40px}\n.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:14px}\n.seg{display:inline-flex;background:#fff;border:1px solid var(--line);border-radius:10px;padding:3px}\n.seg button{border:0;background:none;padding:7px 12px;border-radius:8px;font:inherit;font-size:13px;color:var(--mut);cursor:pointer}\n.seg button.on{background:var(--brand);color:#fff}\n.kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px}\n.k{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}\n.k .v{font-size:28px;font-weight:700;letter-spacing:-.5px}.k .l{font-size:13px;color:var(--mut);margin-top:2px}.k .d{font-size:12px;color:var(--mut);margin-top:6px}\n.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,460px),1fr));gap:12px;margin-top:12px}\n.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;min-width:0}\n.card h2{font-size:15px;margin:0 0 2px}.card p.s{font-size:12px;color:var(--mut);margin:0 0 10px}\n.chart{position:relative}.chart svg{display:block;width:100%;height:200px;overflow:visible}\n.tip{position:absolute;pointer-events:none;background:#17211f;color:#fff;font-size:12px;padding:6px 8px;border-radius:6px;white-space:nowrap;transform:translate(-50%,-110%);display:none}\ntable{border-collapse:collapse;width:100%;font-size:13px}th,td{padding:7px 6px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}th:first-child,td:first-child{text-align:left}th{color:var(--mut);font-weight:600;font-size:12px}\n.tw{overflow-x:auto}\n.bar{height:10px;border-radius:0 4px 4px 0;background:var(--g)}\n.pill{display:inline-block;font-size:12px;padding:2px 8px;border-radius:99px;border:1px solid var(--line)}\n.ok{color:#11683b;border-color:#bfe3cc;background:#eefaf2}.warn{color:#8a4b00;border-color:#f0d9b5;background:#fff7ea}\n.links a{display:inline-block;margin:0 8px 8px 0;padding:8px 12px;border:1px solid var(--line);border-radius:10px;background:#fff;color:var(--brand);text-decoration:none;font-size:13px;font-weight:600}\n#login{max-width:360px;margin:80px auto;background:#fff;border:1px solid var(--line);border-radius:16px;padding:24px}\n#login h2{margin:0 0 6px}#login p{color:var(--mut);font-size:14px;margin:0 0 14px}\n#login input{width:100%;padding:11px 12px;border:1px solid #cfc8ba;border-radius:10px;font:inherit;font-size:16px}\n#login button{margin-top:10px;width:100%;padding:11px;border:0;border-radius:10px;background:var(--brand);color:#fff;font:inherit;font-weight:600;font-size:15px;cursor:pointer}\n.err{color:#a3261b;font-size:13px;margin-top:8px;min-height:16px}\n.muted{color:var(--mut);font-size:12px}\n</style></head><body>\n<header><h1>JK Rent Assessment<small>Management dashboard</small></h1><button id=\"refresh\" hidden>Refresh</button><button id=\"logout\" hidden>Log out</button></header>\n<div id=\"login\"><h2>Sign in</h2><p>Enter your dashboard password (STATS_KEY).</p><form id=\"lf\"><label for=\"pw\" class=\"muted\">Password</label><input id=\"pw\" type=\"password\" autocomplete=\"current-password\" required><button type=\"submit\">Open dashboard</button><div class=\"err\" id=\"lerr\"></div></form></div>\n<main id=\"app\" hidden>\n<div class=\"row\"><div class=\"seg\" id=\"range\"><button data-d=\"7\">7 days</button><button data-d=\"30\" class=\"on\">30 days</button><button data-d=\"90\">90 days</button></div><span class=\"muted\" id=\"upd\"></span></div>\n<div class=\"kpis\" id=\"kpis\"></div>\n<div class=\"grid2\">\n<div class=\"card\"><h2>Excel reports per day</h2><p class=\"s\" id=\"s-x\"></p><div class=\"chart\" id=\"c-x\"></div></div>\n<div class=\"card\"><h2>Website visits per day</h2><p class=\"s\" id=\"s-v\"></p><div class=\"chart\" id=\"c-v\"></div></div>\n<div class=\"card\"><h2>Valuations created per day</h2><p class=\"s\" id=\"s-c\"></p><div class=\"chart\" id=\"c-c\"></div></div>\n<div class=\"card\"><h2>Payments received per day (₹)</h2><p class=\"s\" id=\"s-p\"></p><div class=\"chart\" id=\"c-p\"></div></div>\n</div>\n<div class=\"grid2\">\n<div class=\"card\"><h2>Users by device</h2><p class=\"s\">All time · active = used in the period</p><div class=\"tw\"><table id=\"dev\"></table></div></div>\n<div class=\"card\"><h2>App status</h2><p class=\"s\">Live settings</p><div id=\"status\"></div></div>\n</div>\n<div class=\"card\" style=\"margin-top:12px\"><h2>Recent payments</h2><p class=\"s\">From Razorpay · latest 20</p><div class=\"tw\"><table id=\"pay\"></table></div></div>\n<div class=\"card\" style=\"margin-top:12px\"><h2>Daily table</h2><p class=\"s\">Every count, per day</p><div class=\"tw\"><table id=\"daily\"></table></div></div>\n<div class=\"card\" style=\"margin-top:12px\"><h2>Quick links</h2><div class=\"links\" style=\"margin-top:8px\">\n<a href=\"https://jkrentassessment.github.io/JK-Rent-Assessment/\" target=\"_blank\" rel=\"noopener\">Website</a>\n<a href=\"https://jkrentassessment.github.io/JK-Rent-Assessment/app/\" target=\"_blank\" rel=\"noopener\">Web app</a>\n<a href=\"https://github.com/jkrentassessment/JK-Rent-Assessment/releases\" target=\"_blank\" rel=\"noopener\">APK releases</a>\n<a href=\"https://github.com/jkrentassessment/JK-Rent-Assessment/actions\" target=\"_blank\" rel=\"noopener\">GitHub builds</a>\n<a href=\"https://dashboard.razorpay.com/app/payments\" target=\"_blank\" rel=\"noopener\">Razorpay payments</a>\n<a href=\"https://dash.cloudflare.com/\" target=\"_blank\" rel=\"noopener\">Cloudflare</a>\n</div></div>\n</main>\n<script>\n(function(){\nvar KEY='',DAYS=30,DATA=null;var $=function(id){return document.getElementById(id)};\nvar fmt=function(n){return Number(n||0).toLocaleString('en-IN')};\nvar esc=function(x){return String(x==null?'':x).replace(/[&<>\"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[c]})};\ntry{KEY=sessionStorage.getItem('jkAdm')||''}catch(e){}\nfunction load(){$('upd').textContent='Loading…';return fetch('api/stats?days='+DAYS,{headers:{'X-Key':KEY},cache:'no-store'}).then(function(r){if(r.status===403)throw new Error('Wrong password');if(!r.ok)throw new Error('Server error '+r.status);return r.json()}).then(function(d){DATA=d;show();render()})}\nfunction show(){$('login').hidden=true;$('app').hidden=false;$('refresh').hidden=false;$('logout').hidden=false}\n$('lf').onsubmit=function(e){e.preventDefault();KEY=$('pw').value.trim();$('lerr').textContent='';load().then(function(){try{sessionStorage.setItem('jkAdm',KEY)}catch(e){}}).catch(function(err){$('lerr').textContent=err.message})};\n$('logout').onclick=function(){try{sessionStorage.removeItem('jkAdm')}catch(e){}location.reload()};\n$('refresh').onclick=function(){load().catch(function(e){$('upd').textContent=e.message})};\n[].forEach.call(document.querySelectorAll('#range button'),function(b){b.onclick=function(){[].forEach.call(document.querySelectorAll('#range button'),function(x){x.classList.toggle('on',x===b)});DAYS=+b.dataset.d;load().catch(function(e){$('upd').textContent=e.message})}});\nfunction sum(a){return a.reduce(function(s,x){return s+x},0)}\nfunction bars(el,days,vals,color,unit){\n  var W=600,H=200,L=34,B=22,T=10,n=vals.length,max=Math.max(1,Math.max.apply(null,vals));\n  var nice=Math.pow(10,Math.floor(Math.log10(max)));var step=[1,2,5,10].map(function(m){return m*nice}).find(function(s){return max/s<=4})||nice*10;max=Math.ceil(max/step)*step;\n  var bw=(W-L)/n,g=Math.min(2,bw*0.2),s='<svg viewBox=\"0 0 '+W+' '+H+'\" preserveAspectRatio=\"none\" role=\"img\" aria-label=\"'+esc(el.parentNode.querySelector('h2').textContent)+'\">';\n  for(var y=0;y<=max;y+=step){var py=T+(H-B-T)*(1-y/max);s+='<line x1=\"'+L+'\" x2=\"'+W+'\" y1=\"'+py+'\" y2=\"'+py+'\" stroke=\"#e9e4da\" stroke-width=\"1\"/><text x=\"'+(L-6)+'\" y=\"'+(py+4)+'\" text-anchor=\"end\" font-size=\"11\" fill=\"#5b6663\">'+fmt(y)+'</text>'}\n  vals.forEach(function(v,i){var x=L+i*bw+g/2,w=Math.max(1,bw-g),h=(H-B-T)*v/max,y=H-B-h;\n    if(v>0){var r=Math.min(4,w/2,h);s+='<path d=\"M'+x+' '+(H-B)+'V'+(y+r)+'Q'+x+' '+y+' '+(x+r)+' '+y+'H'+(x+w-r)+'Q'+(x+w)+' '+y+' '+(x+w)+' '+(y+r)+'V'+(H-B)+'Z\" fill=\"'+color+'\"/>'}\n    s+='<rect x=\"'+(L+i*bw)+'\" y=\"'+T+'\" width=\"'+bw+'\" height=\"'+(H-B-T)+'\" fill=\"transparent\" data-i=\"'+i+'\"/>'});\n  var lab=[0,Math.floor((n-1)/2),n-1];lab.forEach(function(i){s+='<text x=\"'+(L+i*bw+bw/2)+'\" y=\"'+(H-6)+'\" text-anchor=\"'+(i===0?'start':i===n-1?'end':'middle')+'\" font-size=\"11\" fill=\"#5b6663\">'+days[i].slice(5).split('-').reverse().join('/')+'</text>'});\n  s+='<line x1=\"'+L+'\" x2=\"'+W+'\" y1=\"'+(H-B)+'\" y2=\"'+(H-B)+'\" stroke=\"#c9c2b4\"/></svg><div class=\"tip\"></div>';el.innerHTML=s;\n  var tip=el.querySelector('.tip'),svg=el.querySelector('svg');\n  svg.addEventListener('mousemove',function(e){var t=e.target;if(!t.dataset||t.dataset.i==null){tip.style.display='none';return}var i=+t.dataset.i,rb=svg.getBoundingClientRect();tip.style.display='block';tip.style.left=((L+i*bw+bw/2)/W*rb.width)+'px';tip.style.top=(T/H*rb.height+10)+'px';tip.textContent=days[i].split('-').reverse().join('/')+' · '+(unit||'')+fmt(vals[i])});\n  svg.addEventListener('mouseleave',function(){tip.style.display='none'});\n}\nfunction render(){\n  var d=DATA,days=d.days,S=function(ev){return days.map(function(x){return (d.daily[x]&&d.daily[x][ev])||0})};\n  var pay=days.map(function(x){return (d.payDaily[x]||0)/100});\n  var k=[[d.users.site,'Website visitors','all time'],[sum(S('visit')),'Website page views','last '+DAYS+' days'],[sum(S('apk')),'Android download clicks','last '+DAYS+' days'],[d.users.app,'App users','all devices, all time'],[d.active,'Active app users','last '+DAYS+' days'],[sum(S('case')),'Valuations created','last '+DAYS+' days'],[sum(S('xlsx')),'Excel reports','last '+DAYS+' days'],[d.payCount,'Paid reports','Razorpay, last '+DAYS+' days'],['₹'+fmt(d.payTotal/100),'Payments received','Razorpay, last '+DAYS+' days']];\n  $('kpis').innerHTML=k.map(function(x){return '<div class=\"k\"><div class=\"v\">'+(typeof x[0]==='number'?fmt(x[0]):esc(x[0]))+'</div><div class=\"l\">'+esc(x[1])+'</div><div class=\"d\">'+esc(x[2])+'</div></div>'}).join('');\n  bars($('c-x'),days,S('xlsx'),'#008a78');$('s-x').textContent='Total '+fmt(sum(S('xlsx')))+' · today '+fmt(S('xlsx')[days.length-1]);\n  bars($('c-v'),days,S('visit'),'#008a78');$('s-v').textContent='Total '+fmt(sum(S('visit')))+' · today '+fmt(S('visit')[days.length-1]);\n  bars($('c-c'),days,S('case'),'#008a78');$('s-c').textContent='Total '+fmt(sum(S('case')))+' · today '+fmt(S('case')[days.length-1]);\n  bars($('c-p'),days,pay,'#b5731a','₹');$('s-p').textContent='Total ₹'+fmt(sum(pay))+' · '+fmt(d.payCount)+' payments';\n  var mx=Math.max(1,Math.max.apply(null,d.devices.map(function(x){return x.users})));\n  $('dev').innerHTML='<tr><th>Device</th><th style=\"text-align:left;width:40%\">Users</th><th>Active</th><th>Opens</th><th>Valuations</th><th>Excel</th></tr>'+d.devices.map(function(x){return '<tr><td>'+esc(x.name)+'</td><td style=\"text-align:left\"><div style=\"display:flex;align-items:center;gap:8px\"><div class=\"bar\" style=\"width:'+Math.round(x.users/mx*100)+'%;min-width:'+(x.users?2:0)+'px\"></div><span>'+fmt(x.users)+'</span></div></td><td>'+fmt(x.active)+'</td><td>'+fmt(x.open)+'</td><td>'+fmt(x.case)+'</td><td>'+fmt(x.xlsx)+'</td></tr>'}).join('');\n  var st=d.status;$('status').innerHTML='<table><tr><td>Payments</td><td><span class=\"pill '+(st.mode==='live'?'ok':'warn')+'\">'+esc(st.mode==='live'?'Live mode':st.mode==='test'?'Test mode':'Not set up')+'</span></td></tr><tr><td>Price per Excel report</td><td>₹'+fmt(st.amount/100)+'</td></tr><tr><td>Launch offer (free Excel)</td><td><span class=\"pill '+(st.offerOn?'ok':'warn')+'\">'+(st.offerOn?'On till 7 Dec 2026':'Ended 7 Dec 2026')+'</span></td></tr><tr><td>Counting since</td><td>'+esc(st.since||'—')+'</td></tr><tr><td>Today (India)</td><td>'+esc(st.today)+'</td></tr></table>';\n  $('pay').innerHTML='<tr><th>Date</th><th>Amount</th><th>Method</th><th>Status</th><th>Case ref</th><th>Payment ID</th></tr>'+(d.payments.length?d.payments.map(function(p){return '<tr><td>'+esc(p.date)+'</td><td>₹'+fmt(p.amount/100)+'</td><td>'+esc(p.method)+'</td><td><span class=\"pill '+(p.status==='captured'?'ok':'warn')+'\">'+esc(p.status)+'</span></td><td>'+esc(p.ref)+'</td><td class=\"muted\">'+esc(p.id)+'</td></tr>'}).join(''):'<tr><td colspan=\"6\" class=\"muted\">'+esc(d.payError||'No payments in this period')+'</td></tr>');\n  var ev=[['visit','Page views'],['apk','APK clicks'],['open','App opens'],['case','Valuations'],['xlsx','Excel'],['paid','Paid']];\n  $('daily').innerHTML='<tr><th>Date</th>'+ev.map(function(e){return '<th>'+e[1]+'</th>'}).join('')+'<th>₹ received</th></tr>'+days.slice().reverse().map(function(x,i){var j=days.length-1-i;return '<tr><td>'+x.split('-').reverse().join('/')+'</td>'+ev.map(function(e){return '<td>'+fmt((d.daily[x]&&d.daily[x][e[0]])||0)+'</td>'}).join('')+'<td>'+fmt(pay[j])+'</td></tr>'}).join('');\n  $('upd').textContent='Updated '+new Date().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'});\n}\nif(KEY)load().catch(function(){try{sessionStorage.removeItem('jkAdm')}catch(e){}KEY=''});\n})();\n</script></body></html>\n";

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (req.method === 'POST' && url.pathname === '/hit') { try { return await hit(req, env); } catch (e) { return json({ ok: false }, 200); } }
    if (req.method === 'GET' && (url.pathname === '/admin' || url.pathname === '/stats')) return new Response(ADMIN_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
    if (req.method === 'GET' && url.pathname === '/api/stats') { try { return await apiStats(url, req, env); } catch (e) { return json({ ok: false, error: e.message }, 500); } }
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
