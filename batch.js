// Pilot sample verifier. Usage (Windows cmd):  set PROBE_FROM=your_real_email@example.com  then  node batch.js
// Sends NO email: it stops after asking each mail server whether a mailbox exists.
// Kept small on purpose: 12 domains, 2 founders each, 3 patterns each, one connection per domain, 5 s pause.
const dns = require('dns').promises, net = require('net'), fs = require('fs');
const FROM = process.env.PROBE_FROM;
if (!FROM) { console.log('Set PROBE_FROM to your own real email address first.'); process.exit(1); }
const TARGETS = [
  ['sarvam.ai', ['Vivek Raghavan', 'Pratyush Kumar']], ['spotdraft.com', ['Shashank Bijapur', 'Madhav Bhagat']],
  ['zluri.com', ['Chaithanya Yembari', 'Ritish Puttaparthi']], ['composio.dev', ['Soham Ganatra', 'Karan Vaidya']],
  ['portkey.ai', ['Ayush Garg', 'Rohit Agarwal']], ['simplismart.ai', ['Amritanshu Jain', 'Devansh Taparia']],
  ['atomicwork.com', ['Vijay Rayapati', 'Kiran Darisi']], ['nanonets.com', ['Sarthak Jain', 'Prathamesh Juvatkar']],
  ['scrut.io', ['Aayush Ghosh Choudhury', 'Pranav Mendiratta']], ['clear.in', ['Archit Gupta', 'Srivatsan Chari']],
  ['whatfix.com', ['Khadim Batti', 'Vara Kumar Namburu']], ['hyperverge.co', ['Kedar Kulkarni', 'Sandeep Kannan']]];
const nm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\s]/g, '').trim().split(/\s+/);
const PAT = [(f, l) => f + '.' + l, f => f, (f, l) => f[0] + l];
const sleep = ms => new Promise(r => setTimeout(r, ms));

function probe(host, addrs) {
  return new Promise(res => {
    const out = { err: null, codes: {} }, s = net.connect(25, host);
    let step = 0, i = 0, buf = '', done = false;
    s.setTimeout(15000, () => { out.err = out.err || 'timeout (port 25 blocked or server slow)'; s.destroy(); });
    s.on('data', d => {
      if (done) return;
      buf += d; const L = buf.trim().split(/\r?\n/), last = L[L.length - 1];
      if (!/\n$/.test(buf) || last[3] === '-') return;
      const code = +last.slice(0, 3); buf = '';
      const quit = () => { done = true; s.write('QUIT\r\n'); s.end(); };
      if (step === 0) { s.write('EHLO verify.local\r\n'); step = 1; }
      else if (step === 1) { s.write('MAIL FROM:<' + FROM + '>\r\n'); step = 2; }
      else if (step === 2) { if (code !== 250) { out.err = 'sender refused (' + code + ')'; return quit(); } s.write('RCPT TO:<' + addrs[0] + '>\r\n'); step = 3; }
      else { out.codes[addrs[i++]] = code;
        if ([421, 450, 451, 452].includes(code)) { out.err = 'rate limited (' + code + ')'; return quit(); }
        if (i < addrs.length) s.write('RCPT TO:<' + addrs[i] + '>\r\n'); else quit(); }
    });
    s.on('error', e => { out.err = out.err || e.code || e.message; });
    s.on('close', () => res(out));
  });
}

(async () => {
  const rows = [['domain', 'mx', 'founder', 'address', 'result', 'smtp_code']], tally = {};
  const add = (k) => tally[k] = (tally[k] || 0) + 1;
  for (const [domain, names] of TARGETS) {
    const mx = (await dns.resolveMx(domain).catch(() => [])).sort((a, b) => a.priority - b.priority);
    if (!mx.length) { console.log(domain, 'no MX'); rows.push([domain, '', '', '', 'no_mx', '']); continue; }
    const host = mx[0].exchange, rnd = 'zz' + Math.random().toString(36).slice(2, 10) + '@' + domain;
    const people = names.map(n => { const p = nm(n); return { n, c: PAT.map(x => x(p[0], p[p.length - 1]) + '@' + domain) }; });
    const r = await probe(host, [rnd, ...people.flatMap(p => p.c)]);
    const catchAll = r.codes[rnd] === 250, answered = Object.keys(r.codes).length > 0;
    console.log(domain.padEnd(18), host.padEnd(44), !answered ? 'CHECK FAILED: ' + r.err : catchAll ? 'catch-all' : 'ok' + (r.err ? ' (stopped: ' + r.err + ')' : ''));
    for (const p of people) for (const e of p.c) {
      const c = r.codes[e];
      const res_ = !answered ? 'check_failed: ' + r.err : catchAll ? 'catch_all_unverifiable' : c === 250 ? 'likely_valid' : c >= 500 ? 'rejected' : 'unknown';
      add(res_.split(':')[0]); rows.push([domain, host, p.n, e, res_, c || '']);
    }
    await sleep(5000);
  }
  fs.writeFileSync('results.csv', rows.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n'));
  console.log('\nSummary (addresses):', tally, '\nSaved results.csv');
})();
