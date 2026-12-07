// Coldflow backend. Run: npm i nodemailer && node server.js   (Node 18+)
// Env: SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS FROM OLLAMA MODEL DAILY_CAP PORT
const http = require('http'), dns = require('dns').promises, net = require('net'), fs = require('fs');
const nodemailer = require('nodemailer');
const { SMTP_HOST, SMTP_PORT = 587, SMTP_USER, SMTP_PASS, FROM = SMTP_USER,
  OLLAMA = 'http://localhost:11434', MODEL = 'llama3.1:8b', PORT = 3000 } = process.env;
const DAILY_CAP = +(process.env.DAILY_CAP || 30);

// ---- tiny JSON persistence (swap for Postgres in production)
const DB = 'queue.json';
const load = () => { try { return JSON.parse(fs.readFileSync(DB)); } catch { return { jobs: [], stop: {}, nextAt: 0 }; } };
const save = d => fs.writeFileSync(DB, JSON.stringify(d, null, 1));

// ---- founder email discovery: priors + per-domain pattern inference
const PAT = [['{first}.{last}', 35, (f, l) => f + '.' + l], ['{first}', 22, f => f], ['{f}{last}', 14, (f, l) => f[0] + l],
  ['{first}{last}', 10, (f, l) => f + l], ['{f}.{last}', 6, (f, l) => f[0] + '.' + l], ['{first}{l}', 4, (f, l) => f + l[0]],
  ['{last}', 3, (f, l) => l], ['{first}_{last}', 3, (f, l) => f + '_' + l], ['{last}.{first}', 2, (f, l) => l + '.' + f]];
const nm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\s]/g, '').trim().split(/\s+/).filter(Boolean);
function discover({ name, domain, known = [] }) {
  const n = nm(name), f = n[0], l = n[n.length - 1], hit = new Set();
  for (const k of known) { const kn = nm(k.name), m = k.email.toLowerCase().match(/^([^@]+)@(.+)$/);
    if (kn.length > 1 && m && m[2] === domain) PAT.forEach((p, i) => { if (p[2](kn[0], kn[kn.length - 1]) === m[1]) hit.add(i); }); }
  let c = (n.length < 2 ? [PAT[1]] : PAT).map(p => ({ pattern: p[0], w: p[1] * (hit.has(PAT.indexOf(p)) ? 25 : 1), email: p[2](f, l) + '@' + domain }));
  const t = c.reduce((a, x) => a + x.w, 0);
  return c.map(x => ({ pattern: x.pattern, email: x.email, score: +(x.w / t).toFixed(3) })).sort((a, b) => b.score - a.score);
}

// ---- verification: MX lookup, RCPT probe, catch-all detection
function probe(host, addrs) {
  return new Promise(res => { const out = {}, s = net.connect(25, host); let step = 0, i = 0, buf = '';
    s.setTimeout(12000, () => s.destroy());
    s.on('data', d => { buf += d; const L = buf.trim().split(/\r?\n/), last = L[L.length - 1];
      if (!/\n$/.test(buf) || last[3] === '-') return; const code = +last.slice(0, 3); buf = '';
      if (step === 0) { s.write('EHLO verify.local\r\n'); step = 1; }
      else if (step === 1) { s.write('MAIL FROM:<' + FROM + '>\r\n'); step = 2; }
      else if (step === 2) { s.write('RCPT TO:<' + addrs[0] + '>\r\n'); step = 3; }
      else { out[addrs[i++]] = code; i < addrs.length ? s.write('RCPT TO:<' + addrs[i] + '>\r\n') : (s.write('QUIT\r\n'), s.end()); } });
    s.on('error', () => res(out)); s.on('close', () => res(out)); });
}
async function verify(domain, emails) {
  const mx = (await dns.resolveMx(domain).catch(() => [])).sort((a, b) => a.priority - b.priority);
  if (!mx.length) return { domain, status: 'no_mx', results: {} };
  const rnd = 'zz' + Math.random().toString(36).slice(2, 10) + '@' + domain;
  const r = await probe(mx[0].exchange, [rnd, ...emails]), catchAll = r[rnd] === 250;
  const results = {}; for (const e of emails) results[e] = catchAll ? 'unverifiable' : r[e] === 250 ? 'likely_valid' : r[e] >= 500 ? 'rejected' : 'unknown';
  return { domain, mx: mx[0].exchange, catchAll, results };
}

// ---- open-source LLM opener via Ollama (human-reviewed, template fallback)
async function opener(lead) {
  try { const r = await fetch(OLLAMA + '/api/generate', { method: 'POST', body: JSON.stringify({ model: MODEL, stream: false,
    prompt: `Write ONE short, specific, non-flattering opening sentence for a cold email to ${lead.first_name}, ${lead.role || 'founder'} at ${lead.company}. No exclamation marks. Output the sentence only.` }) });
    return (await r.json()).response.trim(); } catch { return `I came across ${lead.company} and had a question about how you handle outreach.`; }
}

// ---- throttled sender: daily cap, jitter, suppression
const tx = SMTP_HOST && nodemailer.createTransport({ host: SMTP_HOST, port: +SMTP_PORT, auth: { user: SMTP_USER, pass: SMTP_PASS } });
setInterval(async () => {
  const d = load(), now = Date.now(); if (!tx || now < d.nextAt) return;
  const day = new Date().toISOString().slice(0, 10), today = d.jobs.filter(j => j.status === 'sent' && j.sentAt.slice(0, 10) === day).length;
  const job = d.jobs.find(j => j.status === 'queued' && j.sendAt <= now); if (!job || today >= DAILY_CAP) return;
  if (d.stop[job.to]) { job.status = 'stopped'; return save(d); }
  try { await tx.sendMail({ from: FROM, to: job.to, subject: job.subject, text: job.body, headers: { 'List-Unsubscribe': `<mailto:${FROM}?subject=unsubscribe>` } });
    job.status = 'sent'; job.sentAt = new Date().toISOString(); } catch (e) { job.status = 'bounced'; d.stop[job.to] = 'bounce'; }
  d.nextAt = now + (30 + Math.random() * 90) * 1000; save(d);
}, 15000);

// ---- API
const body = req => new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
http.createServer(async (req, res) => {
  const send = (o, c = 200) => { res.writeHead(c, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }); res.end(JSON.stringify(o)); };
  if (req.method === 'OPTIONS') return send({});
  const b = await body(req), u = req.url;
  if (u === '/api/discover') return send(discover(b));                          // {name,domain,known:[{name,email}]}
  if (u === '/api/verify') return send(await verify(b.domain, b.emails || []));  // {domain,emails:[]}
  if (u === '/api/opener') return send({ opener: await opener(b) });             // {first_name,company,role}
  if (u === '/api/queue') { const d = load(); (b.jobs || []).forEach(j => d.jobs.push({ ...j, status: 'queued', sendAt: +new Date(j.sendAt) })); save(d); return send({ queued: (b.jobs || []).length }); }
  if (u === '/api/stop') { const d = load(); d.stop[b.email.toLowerCase()] = b.reason || 'replied'; save(d); return send({ ok: true }); }
  if (u === '/api/stats') { const d = load(), c = {}; d.jobs.forEach(j => c[j.status] = (c[j.status] || 0) + 1); return send({ jobs: c, stopped: Object.keys(d.stop).length }); }
  send({ error: 'not found' }, 404);
}).listen(PORT, () => console.log('Coldflow API on :' + PORT));
