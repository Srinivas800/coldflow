# Coldflow

Warm outreach to Indian startup founders. Built for the Proofr full-stack internship assignment (reference tool: mpped.com).

**Flow:** add your background -> ranked founders with the reason each is relevant -> founder profile -> personalised email (intro, follow-up, thank-you) -> test-send to yourself -> outreach tracker.

No real founder is ever emailed. Test sends go only to the address you enter on the Profile tab. No API keys, no paid services.

## Run the app (no install)
Open `index.html` in a browser, or host the folder on GitHub Pages / Netlify.
1. Profile: paste your CV text (or click "Load sample CV"), then fix any extracted fields.
2. People: founders ranked by interests, city, skills and shared school or employer.
3. Open a person, then "Draft email". Edit it. "Test-send to myself" opens a mail draft to your own address.
4. Tracker: set status (contacted, followed up, replied, coffee chat, thanked) and notes. Data stays in your browser (localStorage).

## Founder email check (pilot)
Requires Node 18+ and a network that allows outbound port 25. No install needed.

Single company:
    node verify.js hasura.io "Tanmai Gopal" "Rajoshi Ghosh"

Pilot batch (12 companies, writes results.csv). Use your own real email as the sender:
    Windows cmd:  set PROBE_FROM=you@example.com
                  node batch.js
    Mac/Linux:    PROBE_FROM=you@example.com node batch.js

Method: guess likely addresses (first.last, first, flast), look up the MX host, ask the mail server whether each mailbox exists (RCPT TO), and probe one random address to detect catch-all domains, which are reported as unverifiable. No email is sent. The probes stop before any message data. Requests are spaced out and kept small.

## Optional backend (not used by the web page)
`server.js` exposes /api/discover, /api/verify, /api/opener (Ollama, open-source LLM), /api/queue (throttled sending) and /api/stop.
    npm install
    SMTP_HOST=... SMTP_USER=... SMTP_PASS=... FROM=... node server.js
It has not been load-tested. Never commit credentials.

## Data
The startup list inside `index.html` is a seed shortlist. Founder names and domains must be verified against company sites or LinkedIn before relying on them. Six companies were cross-checked by web search and are marked "cross-checked" in the app; the rest are marked "unverified". Placeholder rows without founder names were removed.

## Limitations
- CV extraction is rule-based (keywords and patterns), not an ML model.
- Founder backgrounds are empty, so school and employer matching only works once you add them.
- About half of the pilot domains were catch-all and cannot be verified by SMTP alone.
- No automatic reply detection (status is updated by hand).
"# coldflow" 
