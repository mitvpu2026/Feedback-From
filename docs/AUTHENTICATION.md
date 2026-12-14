# Authentication and Security Guide

How students and the admin sign in, what each role may do, and how the portal resists unauthorised access.

> **Source of truth:** derived from `server.js`, `db.js` and `import-roster.js` (there are no separate PRD or DESIGN documents). Related: [BACKEND.md](BACKEND.md), [TESTING.md](TESTING.md).

## 1. Approach

| Decision | Choice | Reason |
|---|---|---|
| Identity source | Department **roster** (PRN and semester), loaded by an admin | Only enrolled students can exist. No self-registration, so no fake accounts |
| Student credential | Random **access code** per student (10 characters, about 50 bits) | No email infrastructure needed, nothing for students to forget or reuse from other sites |
| Admin credential | One password from the server environment | Never stored in code or the database |
| Session | Server-side session, random token in an `HttpOnly` cookie | Can be revoked instantly. Nothing sensitive in the browser |
| Not used | JWT, OAuth, social login, email verification | See sections 4, 7 and 8 |

## 2. Roles and permissions

| Role | Obtained by | Can | Cannot |
|---|---|---|---|
| Anonymous | n/a | Load the page, `/privacy`, `/terms`, `/healthz`, sign in | Anything under `/api` except the two login routes |
| Student | PRN + access code | See own semester's courses, submit once per course, change own code, delete own account | See anyone's ratings, other semesters' courses, any admin route |
| Admin | Admin password | Participation counts, ratings (after close, 5+ responses), CSV downloads, reset a student's code, close the window | See individual ratings, comments, or which student gave which rating |

There are exactly two privileged roles and they use **separate cookies** (`sid`, `asid`), so a student session can never act as admin.

## 3. Registration flow (roster import)

There is no sign-up page. An admin with server access:

```bash
printf 'prn,sem\n2201001,V\n2301002,III\n' > roster.csv
node import-roster.js roster.csv
# Added/reset 2, skipped existing 0, invalid 0. Credentials: credentials-202612061200.csv
```

1. Each valid row gets a random 10-character code from an alphabet without look-alike characters (no `0 O 1 I`).
2. Only a salted scrypt hash is stored. The plain codes exist only in `credentials-<time>.csv` (file mode `0600`).
3. Give each student their own code privately, then delete the file.
4. Re-running the import skips existing students. `--reset` issues new codes for everyone in the file.

## 4. Email verification

Not used. Control of an email address would not prove enrolment, while the roster plus a private code does. If the university later wants email sign-in, add it as an additional route that maps a verified college address to a roster PRN.

## 5. Login flow

### Student

```http
POST /api/login
Content-Type: application/json
Origin: https://feedback.example.edu

{ "prn": "2201001", "code": "K7M2Q9XPT4" }
```

Success:

```http
200 OK
Set-Cookie: sid=<64 hex>; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600; Secure
{ "prn": "2201001", "sem": "V", "courses": [ ... ], "done": [], "closed": false }
```

Failure, identical for a wrong code and an unknown PRN (no account enumeration):

```http
401 { "error": "Invalid PRN or access code." }
429 { "error": "Too many attempts. Try again in 15 minutes." }
```

Steps on the server: normalise input, check lockouts, look up the roster, hash the code with the stored salt (or a dummy salt if the PRN is unknown, so timing matches), compare in constant time, delete any old session, create a new one.

### Admin

```http
POST /api/admin/login
{ "password": "..." }

200 { "ok": true }          Set-Cookie: asid=...; Max-Age=1200
401 { "error": "Wrong password." }
```

### Sign out

`POST /api/logout` and `POST /api/admin/logout` delete the session on the server and expire the cookie.

## 6. Access code reset

**Student lost their code, or is locked out:** an admin opens the Admin tab, "Reset a student access code".

```http
POST /api/admin/reset-code
{ "prn": "2201001" }

200 { "prn": "2201001", "code": "H4TZ8W2NBC" }      shown once
404 { "error": "No student with that PRN in the roster." }
```

The old code stops working immediately, the student's active sessions are deleted, and any lockout on that PRN is cleared. Share the new code privately. The action is logged as `admin_reset_code`.

**Admin password forgotten or leaked:** change `ADMIN_PASSWORD` in the host's environment settings and restart. All admin sessions end at restart.

## 7. Social login

Not applicable. Students have no shared external identity provider with the department, and third-party sign-in would also tell that provider which students use a feedback tool.

## 8. Session management

| Property | Student (`sid`) | Admin (`asid`) |
|---|---|---|
| Token | 32 random bytes, hex | same |
| Cookie flags | `HttpOnly`, `SameSite=Strict`, `Path=/`, `Secure` in production | same |
| Idle timeout | 60 minutes (sliding) | 20 minutes (sliding) |
| Absolute limit | 8 hours | 8 hours |
| Storage | Server memory only | same |
| Rotation | New token on every sign-in, old one deleted | same |
| Ended by | Sign out, expiry, code change on another device, code reset, account deletion, server restart | Sign out, expiry, restart |

There are no access and refresh tokens. A server-side session gives the same result with simpler revocation. Because sessions are in memory, a restart signs everyone out (they just sign in again), and only one server instance may run until sessions move to Redis.

## 9. Protected routes and middleware

**Backend (the real protection).** Every route under `/api` is either a login route or wrapped in `auth('sid')` or `auth('asid')`, which checks that the cookie maps to a live session of that role. The student's PRN always comes from the session, never from the request.

Order of middleware: security headers → API request log → same-origin and JSON-only check for writes → body parser (20 KB) → flood limit → route.

**Frontend (convenience only).** `public/app.js` shows sign-in or the course list depending on `GET /api/me`, and the Admin tab depends on `GET /api/admin/summary`. Hiding screens is not security. Any 401 returns the user to the sign-in screen with a message.

## 10. Role-based access control matrix

| Route | Anonymous | Student | Admin |
|---|---|---|---|
| `POST /api/login`, `POST /api/admin/login` | allowed | allowed | allowed |
| `GET /api/me`, `POST /api/submit` | 401 | allowed | 401 |
| `POST /api/account/change-code`, `/delete` | 401 | allowed (own account) | 401 |
| `GET /api/admin/*`, `POST /api/admin/reset-code`, `/close` | 401 | 401 | allowed |

Enforced and tested in `test/api.test.js` ("protected routes return 401", "a student session cannot open admin routes").

## 11. Profile management

A student's profile is their PRN and semester, which come from the roster and are read-only. The only self-service change is the access code.

```http
POST /api/account/change-code
{ "current": "K7M2Q9XPT4", "next": "my-own-passphrase" }

200 { "ok": true }
403 { "error": "Current access code is incorrect." }
400 { "error": "New access code must be 10 to 32 characters and not repetitive." }
```

Rules: 10 to 32 characters, at least 4 different characters, not equal to the current code. Codes are case-insensitive. Wrong current codes count toward the same 5-attempt PRN lockout. After a change, the student stays signed in on this device and is signed out everywhere else.

## 12. Account deletion

`POST /api/account/delete` removes the student's roster entry (PRN, salt, hash) and their record of which courses were submitted, ends the session, and returns `{ "ok": true }`. Ratings already submitted remain because they carry no link to the student. This is stated in the Privacy Policy.

## 13. Security practices in place

| Area | Control |
|---|---|
| Password storage | scrypt (Node defaults N=16384, r=8, p=1), unique 16-byte salt, constant-time comparison |
| Brute force | 5 failed attempts per PRN, 100 per IP (students), 5 per IP and 30 overall (admin), all in 15-minute windows. Flood limit 3000 API requests per IP per 15 minutes |
| Enumeration | Same error and same hashing work for unknown PRN and wrong code |
| Sessions | Random 256-bit tokens, `HttpOnly`, `SameSite=Strict`, `Secure`, idle and absolute expiry, rotation at sign-in |
| CSRF | `SameSite=Strict` plus required same-origin `Origin` header plus JSON-only writes |
| XSS | Strict CSP (`script-src 'self'`, no inline scripts, no third-party hosts), all output HTML-escaped |
| Clickjacking and sniffing | `X-Frame-Options: DENY`, CSP `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: no-referrer` |
| Transport | HSTS in production, `Secure` cookies. HTTPS is terminated by the host |
| Injection | Prepared statements only |
| Information leaks | No stack traces, no `X-Powered-By`, only `public/` is served |
| Secrets | Admin password only in the environment. `.env` and `credentials-*.csv` are git-ignored |
| Anonymity | Identity and answers in separate tables, no timestamps, random ids, 5-response minimum, results only after close |
| Audit | Admin sign-ins, resets and window close are logged |
| Dependencies | Two runtime dependencies. `npm audit` runs in CI |

Known trade-off: a person who knows a PRN can lock that student out for 15 minutes by guessing wrongly. An admin reset clears it immediately.

## 14. Configuration

| Variable | Effect on authentication |
|---|---|
| `ADMIN_PASSWORD` | Required, 12+ characters. Use a long passphrase |
| `NODE_ENV=production` | Adds `Secure` to cookies and enables HSTS. Do not enable without HTTPS or sign-in will appear to fail |
| `TRUST_PROXY=1` | Needed behind a reverse proxy so lockouts use the real client IP rather than the proxy's |

## 15. Testing checklist for authentication flows

Automated (see [TESTING.md](TESTING.md)):

- [x] Protected routes return 401 without a session
- [x] Wrong code, unknown PRN, SQL-injection PRN and empty body all give the same 401
- [x] Cookie is `HttpOnly` and `SameSite=Strict`
- [x] Student session cannot reach admin routes
- [x] Cross-origin, missing-origin and non-JSON writes are refused
- [x] PRN lockout after 5 failures, even for the correct code; other students unaffected
- [x] Admin lockout after 5 failures
- [x] Admin reset: old code dies, new works, lockout cleared
- [x] Change code: wrong current, weak new, same as old, success, other devices signed out, case-insensitive
- [x] Sign out ends the session; session survives a page reload
- [x] Delete account blocks future sign-in and drops roster totals

Manual before launch:

- [ ] On the live HTTPS site, confirm the cookie shows `Secure` in the browser's developer tools
- [ ] Confirm lockouts count real client IPs (sign in wrongly from two networks)
- [ ] Confirm the admin password is not in the repository or logs
- [ ] Confirm `credentials-*.csv` files were deleted after distribution

## 16. Common issues and troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Sign-in "works" but the page returns to sign-in | `NODE_ENV=production` over plain HTTP, so the `Secure` cookie is dropped | Serve over HTTPS or unset `NODE_ENV` for local use |
| Everyone locked out at once | Behind a proxy without `TRUST_PROXY=1`, so all requests share one IP | Set `TRUST_PROXY=1` |
| Server will not start: "Set ADMIN_PASSWORD" | Missing or shorter than 12 characters | Set a longer passphrase |
| Students suddenly signed out | Server restarted (sessions are in memory) or idle for over an hour | Sign in again |
| One student cannot sign in | PRN lockout or typo in the code | Wait 15 minutes or reset the code in the Admin tab |
| "Too many attempts" for the admin | 5 wrong passwords from this IP | Wait 15 minutes. A restart also clears it |
| Student says "already submitted" but cannot see it | Submitted on another device or earlier | The course list shows Submitted. Duplicates are blocked by design |
| Import skipped students | They already existed, or the row was invalid | Use `--reset` to reissue codes. Check the printed "Skipped invalid row" lines |
