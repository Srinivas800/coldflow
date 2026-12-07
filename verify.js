// Usage: node verify.js <domain> "<Founder Name>" ["<Founder Name>" ...]
// Example: node verify.js hasura.io "Tanmai Gopal" "Rajoshi Ghosh"
// Needs Node 18+ and a network that allows outbound port 25. No packages to install.
// Optional: PROBE_FROM=you@yourdomain.com node verify.js ...  (use an address on a domain you own)
const dns = require('dns').promises, net = require('net');
const [domain, ...names] = process.argv.slice(2);
if (!domain || !names.length) { console.log('Usage: node verify.js <domain> "<Founder Name>" ...'); process.exit(1); }
const FROM = process.env.PROBE_FROM || 'probe@example.com';
const nm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\s]/g, '').trim().split(/\s+/);
const PAT = [(f, l) => f + '.' + l, f => f, (f, l) => f[0] + l, (f, l) => f + l, (f, l) => f + l[0]];

function probe(host, addrs) {
  return new Promise(res => {
    const out = { err: null, codes: {} }, s = net.connect(25, host);
    let step = 0, i = 0, buf = '';
    s.setTimeout(15000, () => { out.err = 'timeout (port 25 may be blocked on this network)'; s.destroy(); });
    s.on('data', d => {
      buf += d; const L = buf.trim().split(/\r?\n/), last = L[L.length - 1];
      if (!/\n$/.test(buf) || last[3] === '-') return;       // wait for the full reply
      const code = +last.slice(0, 3); buf = '';
      if (step === 0) { s.write('EHLO verify.local\r\n'); step = 1; }
      else if (step === 1) { s.write('MAIL FROM:<' + FROM + '>\r\n'); step = 2; }
      else if (step === 2) { s.write('RCPT TO:<' + addrs[0] + '>\r\n'); step = 3; }
      else { out.codes[addrs[i++]] = code; if (i < addrs.length) s.write('RCPT TO:<' + addrs[i] + '>\r\n'); else { s.write('QUIT\r\n'); s.end(); } }
    });
    s.on('error', e => { out.err = out.err || e.code || e.message; res(out); });
    s.on('close', () => res(out));
  });
}

(async () => {
  const mx = (await dns.resolveMx(domain).catch(() => [])).sort((a, b) => a.priority - b.priority);
  if (!mx.length) return console.log(domain + ': no MX records, this domain cannot receive email.');
  const host = mx[0].exchange, rnd = 'zz' + Math.random().toString(36).slice(2, 10) + '@' + domain;
  const people = names.map(n => { const p = nm(n), f = p[0], l = p[p.length - 1]; return { n, c: (p.length < 2 ? [PAT[1]] : PAT).map(x => x(f, l) + '@' + domain) }; });
  const all = [rnd, ...people.flatMap(p => p.c)];
  const r = await probe(host, all);
  console.log('MX:', host);
  if (r.err && !Object.keys(r.codes).length) return console.log('Could not complete the check: ' + r.err);
  const catchAll = r.codes[rnd] === 250;
  if (catchAll) console.log('NOTE: catch-all domain (a random address was accepted). Results below are unverifiable.');
  for (const p of people) {
    console.log('\n' + p.n);
    for (const e of p.c) {
      const c = r.codes[e];
      console.log('  ' + e.padEnd(38), catchAll ? 'accepted (unverifiable)' : c === 250 ? 'LIKELY VALID' : c >= 500 ? 'rejected' : 'unknown (' + (c || 'no answer') + ')');
    }
  }
})();
