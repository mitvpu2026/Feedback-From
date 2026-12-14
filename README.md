# Course Feedback Portal (MIT Vishwaprayaag University)

Node.js + SQLite. Fonts are self-hosted, so no student traffic goes to third parties. Students sign in with PRN + access code. Admins see only aggregates.

## Documentation
- [docs/BACKEND.md](docs/BACKEND.md): database, migrations, API, logging, scaling
- [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md): sign-in, sessions, roles, security controls
- [docs/TESTING.md](docs/TESTING.md): test strategy, commands, checklists

## Run locally
```
npm install
ADMIN_PASSWORD='a-long-passphrase' npm start        # http://localhost:3000
```
`ADMIN_PASSWORD` is required (12+ characters). The server refuses to start without it. Needs Node 22+.

Other commands: `npm test`, `npm run test:e2e`, `npm run load`, `npm run migrate`, `npm run seed -- --responses` (development only), `npm run backup`.

## Load students (once per semester)
1. Make `roster.csv`:
   ```
   prn,sem
   2201001,V
   2301002,III
   ```
2. `node import-roster.js roster.csv` creates `credentials-<time>.csv` with a random 10-character access code per student.
3. Give each student their own code privately (class mail, in person), then **delete the credentials file**. Only salted hashes are stored.
4. Lost code: `node import-roster.js roster.csv --reset` issues new codes for everyone in that file.

The roster also supplies the real "total students" for the participation report.

## Deploy
Use any host that gives HTTPS (Render, Railway, a VPS behind Nginx/Caddy). Set the variables from `.env.example`, including `NODE_ENV=production` and `TRUST_PROXY=1`. Put the database on a persistent disk (`DB_PATH`) and back it up. Run a single instance (sessions and rate limits are in memory).

## Admin flow
Sign in on the Admin tab. While the feedback window is open, admins see participation counts only. **Close window and publish results** stops submissions and unlocks the rating summary and CSV (courses with fewer than 5 responses stay hidden).

## Security design
- **Authentication:** per-student access codes (salted scrypt hashes, constant-time compare, same work for unknown PRNs). Admin password from the environment, never in code.
- **Sessions:** random 256-bit tokens, `HttpOnly`, `SameSite=Strict`, `Secure` in production, idle timeout (student 60 min, admin 20 min), 8 h absolute limit, new token on every login.
- **Brute force:** 5 failed logins per PRN and 5 per IP for admin, 15 minute lockout. A student can be locked out by someone guessing their PRN; they wait 15 minutes or you reset them.
- **Authorisation:** every API route checks the session role on the server. A student can only rate their own semester's courses, once each. The browser is never trusted.
- **Anonymity:** `submissions` (who filled) and `ratings` (what they answered) share no key. Ratings have a random ID and no timestamp. They are written in one transaction. Comments are stored but never exported or shown to admins.
- **Small-group protection:** averages need 5+ responses and appear only after the window closes, so an admin cannot watch averages change to infer one student's answer.
- **Web hardening:** strict CSP (no inline scripts, no third-party scripts), no framing, `nosniff`, no referrer, HSTS in production, same-origin and JSON-only writes (CSRF), 20 KB body limit, parameterised SQL, output escaping, CSV formula guard, no stack traces, only `public/` is served.

## Production checklist
| Item | Status |
|---|---|
| Login / logout | Student and admin, server-side sessions. Students can also change their own access code |
| Password reset | Admin tab: **Reset a student access code** (also clears lockouts). Admin password is changed in the host environment |
| Email verification | Not needed: identity comes from the department roster and per-student codes |
| Loading, empty, error states | Buttons show progress, empty lists explain what to do, network and server errors give a clear message with a reference |
| Form validation | In the browser for quick feedback, repeated on the server (the server is the real check) |
| Rate limiting | Login, admin login and a general API flood limit |
| Database backups | Automatic on start and every 24 h, 14 copies kept in `data/backups/` (`npm run backup` for a manual one). **Copy these off the server too**, they contain PRNs and ratings |
| Row-level security | Equivalent enforced in server code: every query uses the signed-in student's PRN from the session, never from the request |
| API keys off the frontend | No keys exist in the browser. The admin password lives only in the server environment |
| Mobile layout | Single-column below 760 px |
| Custom 404 | `public/404.html` |
| Analytics | Deliberately none. Third-party analytics would track students on an anonymous feedback form. Use host-level request logs if you need traffic numbers |
| Error tracking | Server errors are logged as JSON with a short reference that is also shown to the user. Connect your host log alerts, or add Sentry on the server if wanted |
| Privacy policy / Terms | `/privacy` and `/terms`. Check the retention wording and add a contact email before launch |
| Delete account | Student **Delete my account** removes PRN, code and submission record. Ratings are unlinkable so they stay |
| Onboarding | "How it works" steps shown on first sign-in |

## Known limits
- Admin sees participation counts, not names. A database owner (whoever hosts it) could still read the tables: protect server and backup access.
- If only a few students are in a course, even a "5+" average reveals little privacy. Prefer closing after most students have submitted.
- Not a substitute for a security review before a university-wide rollout.
