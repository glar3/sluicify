# Response capture demo (fixture-only)

A local proof of concept: a scan of a **made-up test page** can keep the decoded text of its scripts and stylesheets for 24 hours, and the owner can read them in a read-only **Response** tab of the request inspector. Synthetic content only. It is **not production-ready**, it is off in every normal run, and it makes no claim about real sites.

## Run it

```powershell
npm --prefix web run build            # once
npm --prefix server run demo:capture
```

Open the printed address (`http://127.0.0.1:3210`) and follow the numbered steps it prints. It uses a fake sign-in provider and a fake scanner (no Google, no real site, no browser), temporary directories for the database, the response store and the key ring (random test keys, deleted when you press `q`), and never touches your data, the running stack or any real secret. It refuses to start if `NODE_ENV=production` or `PUBLIC_URL` is set.

What to look at:

| Step | What it shows |
|---|---|
| type `example.org`, then `fx.test` | the opt-in only appears for a fixture address, and starts unticked |
| tick, scan | a line says what was kept and what was skipped, and why |
| Requests > `app.js` > Response | read-only text, line numbers, highlighting, fake secrets masked, hostile markup shown as text |
| `/`, Wrap, Show original, Copy | search, wrapping, and copying exactly what is shown (the button says masked or original) |
| terminal: `b`, then reload | the "page" now serves version B; the saved text is still version A and nothing was fetched or rescanned |
| terminal: `d`, then reload | 25 hours pass; the response is expired, the scan is unchanged |
| `cookie.js`, `logo.png`, `style.css` | skipped (with the reason), not eligible, and a stylesheet |
| narrow window | the reader becomes a full-screen dialog |

## The real-browser side

The demo's fake scanner stands in for Chromium. The real capture path (a sandboxed Chromium behind the real egress gateway code, against a `.test` fixture site, with the exact-version guard) is exercised by `bash scripts/isolation/run-capture-e2e.sh` (disposable hardened containers, no network), which also runs the whole UI workflow in that Chromium.

## Architecture in one picture

```
 browser ──(opt-in, session cookie)──▶ app ── signed ticket (capture flag inside the signature) ──▶ scanner ──▶ Chromium ──▶ gateway ──▶ page
    ▲                                   │                                                              │ (CDP session: counts bytes, reads only finished, eligible, cookie-free GET JS/CSS)
    │ text/plain, nosniff, CSP sandbox  │ validateCapture (rebuilds the answer; drops anything off-schema)
    └──────── owner-only API ◀── encrypted body store (own SQLite file, daily random keys, quotas, 24 h, tombstones)
                                  ▲                    ▲
                                  │                    └── key ring (own directory, 0600, today + yesterday only)
                                  └── decision ledger (hash-only): deletions are remembered, so an older copy of the store cannot revive them
```

## Main trade-offs

- **Decoded text, not wire bytes.** The browser's own decoded text is the only thing available without a second request. Anything that cannot be proven to be plain UTF-8 text is skipped rather than converted.
- **No refetch, ever.** Capture only reads what the browser already received. It cannot be made to request anything, and an unfinished or unaccounted response is skipped with a reason.
- **Separate, never-backed-up store.** Bodies are short-lived derived evidence, so they live in their own file and are not in backups: restoring the database cannot bring one back. The cost is that a restore loses saved responses.
- **Masking is best effort.** It hides shapes it knows (tokens, keys, emails, `secret = "..."`), keeps line numbers, and is tested against hostile input and against what it misses. It is not a reason to collect or share anything sensitive.
- **CodeMirror, loaded only on demand.** Search, line numbers, highlighting and keyboard behaviour for free, at about 150 kB gzip in a separate chunk that is fetched only when a Response is opened.

## Protections that are implemented

Fixture-only by construction (reserved `.test` names, checked in the app, in the scanner's own settings and per request; refuses to start on a bad configuration); capture flag signed in the ticket; exact Chromium version guard with no override; cookie, credential, private and `Vary` exclusions; per-body, per-scan, per-account and global limits; owner-only access (another account gets a plain 404); responses served as `text/plain` with `nosniff` and a sandbox CSP; 24-hour expiry checked on every read plus scheduled and start-up cleanup; deletion by owner, scan or account with tombstones and ledger records; fail-closed on a missing key ring or an unreadable ledger; bodies, keys and text never in shares, exports, backups, logs or the scan's own answer.

## Known limits

Synthetic fixtures only, one Chromium build, no real-site coverage claim, local test key custody (same host as the data), no privacy or legal review, no sharing, and the V0 memory observations stand (capture adds little, but Chromium's own page buffering is outside what it can bound).
