# Testing and QA Guide

Testing strategy for the Course Feedback Portal. Everything marked **automated** runs with the commands in section 15 and in CI.

> **Source of truth:** derived from the code, `test/`, and the other guides (there are no separate PRD or FEATURES documents, so the feature list in section 12 is taken from the portal's behaviour). Related: [BACKEND.md](BACKEND.md), [AUTHENTICATION.md](AUTHENTICATION.md).

## 1. Testing strategy

| Type | Goal | How | Status |
|---|---|---|---|
| API and integration | Every route behaves correctly, enforces permissions, and writes the right data | `node:test` against a real server and real database | Automated (46 tests in 3 files) |
| Unit (logic) | Scoring, weights, validation rules are exact | Tested through the API with known inputs, because the logic lives inside route handlers | Automated |
| Database | Schema, migrations, indexes, anonymity, backups | `test/db.test.js` opens the database file directly | Automated |
| End-to-end | Real user journeys in a real browser | Playwright (Chromium) | Automated (11 tests) |
| Responsive and accessibility | Usable on phones, WCAG 2.1 AA | Playwright + axe-core | Automated for Chromium; manual for other browsers |
| Performance | Peak-hour sign-in and submission | `npm run load` | Automated |
| Security | Authentication, authorization, injection, headers | API tests + dependency audit | Automated, plus manual review before launch |

Priorities, in order: **(1)** no one can see or change what they should not, **(2)** anonymity holds, **(3)** the numbers are right, **(4)** it works on a phone.

## 2. Test environments

| Environment | Purpose | Data | Notes |
|---|---|---|---|
| Automated tests | Every `npm test` and CI run | Throw-away database in the OS temp folder, random free port, generated roster | Created and deleted by `test/helpers.js`. Cannot touch real data |
| Local development | Manual exploring | `npm run seed -- --responses` | `NODE_ENV` not `production`, plain HTTP is fine |
| Staging (recommended) | Rehearsal with the department | A copy of the real roster with test codes | Same host type and HTTPS as production. Run the manual checklists here |
| Production | Live feedback | Real | Only the smoke test in section 15. Never run seed or load tests |

## 3. Tools and frameworks

| Tool | Used for |
|---|---|
| `node:test` and `node:assert` (built in) | API, database and logic tests. No test framework dependency |
| `playwright-core` | Browser automation (Chromium). Needs `npx playwright-core install chromium`, or `CHROME_PATH` to an existing browser |
| `axe-core` | Automated accessibility audit inside the browser tests |
| `better-sqlite3` | Reads the test database directly for integrity checks |
| `npm audit` | Known vulnerabilities in dependencies |
| GitHub Actions | Runs everything on every push (section 14) |
| curl | Manual API checks |

## 4. Unit and logic testing

The scoring logic is inside `summary()`, so it is tested end to end with controlled inputs instead of being mocked. Example cases in `test/api.test.js`:

| Input | Expected | Test |
|---|---|---|
| Five students answer 5 to every statement | Every category and overall = `100.0` | "scores are exact" |
| Five students answer 4 to every statement | Overall = `80.0` | "scores are exact" |
| Statement 0 answered 1 while all others are 5 | Still `100.0` (statement 0 ignored) | "scores are exact" |
| Category A = 5, all others = 1 | A `100.0`, others `20.0`, overall `28.0` (checks the 10/25/30/25/10 weights) | "category weights are applied" |
| 4 responses | `Hidden (<5)` | "courses with fewer than 5 responses are hidden" |
| Window still open | `After window closes` | "rating averages stay hidden" |

Example of how a case is written:

```js
it('category weights are applied (A=100%, rest=20% gives 28.0)', async () => {
  for (const i of [1, 2, 3, 4, 5])
    await s.call(V(i), '/api/submit', { course: 'SC3222', answers: answers({ A: 5, other: 1 }) });
  // close the window, then:
  assert.deepEqual(row('SC3222').slice(5), ['100.0', '20.0', '20.0', '20.0', '20.0', '28.0']);
});
```

## 5. API testing

Run against a live server. Replace the host as needed.

```bash
BASE=http://localhost:3000
# 1. Unauthenticated access is refused
curl -s -o /dev/null -w '%{http_code}\n' $BASE/api/admin/summary                       # 401

# 2. Wrong credentials give a generic error
curl -s -X POST $BASE/api/login -H 'Content-Type: application/json' -H "Origin: $BASE" \
  -d '{"prn":"demo-v-01","code":"WRONGCODE1"}'                                          # {"error":"Invalid PRN or access code."}

# 3. Cross-origin write is blocked
curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/api/login \
  -H 'Content-Type: application/json' -H 'Origin: https://evil.example' -d '{}'         # 403

# 4. Sign in and keep the cookie, then submit
curl -s -c jar -X POST $BASE/api/login -H 'Content-Type: application/json' -H "Origin: $BASE" \
  -d '{"prn":"demo-v-01","code":"<code from seed>"}'
curl -s -b jar -X POST $BASE/api/submit -H 'Content-Type: application/json' -H "Origin: $BASE" \
  -d '{"course":"SC3211","answers":[5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5]}'      # {"ok":true}, repeat gives 409
```

| Request | Expected |
|---|---|
| `POST /api/submit` with 20 answers, a `6`, a `2.5`, a `"5"`, or `null` | 400 |
| Course from another semester or unknown | 400 |
| Second submission for the same course, also 6 at once | 409 for all but one |
| `POST /api/login` with form encoding | 415 |
| Malformed JSON, or a 30 KB body | 400 |
| `GET /api/admin/rating_summary.csv` as student | 401 |
| `GET /api/admin/rating_summary.csv` as admin | 200, `text/csv`, `attachment`, no comments or PRNs |

## 6. Integration testing

Integration tests cover API plus database together. `test/db.test.js` drives real submissions through the API, then inspects the file with SQLite:

- Both stores receive the right rows from one submission, and a duplicate adds nothing.
- Deleting an account removes roster and submission rows and lowers the roster total, while ratings remain.
- A reset changes the stored hash and salt, and the old code stops working.
- Backup file contains the same row counts as the live database.

## 7. End-to-end testing (key user flows)

`test/e2e/e2e.test.js` drives Chromium through the real interface:

| Flow | Checks |
|---|---|
| Sign-in validation | Empty PRN, short code and wrong code each show a clear message. Enter key submits |
| First visit | Onboarding steps shown, course list shows Pending |
| Submit feedback | Unanswered questions are highlighted (21 of 21), progress bar reaches 21 of 21, comment counter counts, submission shows a success message and marks the course Submitted, reopening shows "already submitted" |
| Session | Survives reload, ends on sign out |
| Change access code | Mismatch error, success message, sign in with the new code |
| Delete account | Confirmation step, cancel works, delete signs out with a notice |
| Admin | Wrong password message, sign in, reset a code (shows a 10-character code), unknown PRN error, cancel then confirm closing the window, CSV link present, sign out |

## 8. UI/UX checklist

Automated items are marked **A**. Do the manual items on staging with real devices.

**Responsive**
- [x] **A** No horizontal scrolling at 360 px and 768 px on sign-in, course list and rating form
- [x] **A** Rating buttons at least 32 px wide
- [ ] Rating buttons easy to tap with one thumb on a real phone
- [ ] Landscape orientation on a phone
- [ ] Text still readable with the browser font size set to Large

**Accessibility (WCAG 2.1 AA)**
- [x] **A** No serious or critical axe violations on sign-in, course list, rating form, rating form with errors, change-code form, admin sign-in, admin, privacy, terms and 404
- [x] **A** Admin tables can be scrolled with the keyboard
- [ ] Complete a whole submission with the keyboard only (Tab, arrow keys on radio groups, Space)
- [ ] Screen reader pass (NVDA or TalkBack): errors are announced, rating groups make sense
- [ ] Zoom to 200% without losing content

**Cross-browser** (Chromium is automated)
- [ ] Chrome on Android
- [ ] Safari on iPhone
- [ ] Firefox desktop
- [ ] Edge desktop

**Content**
- [ ] Course names, instructors and credits match the current timetable (`courses.json`)
- [ ] Privacy and Terms wording approved, retention period and contact added

## 9. Performance testing

```bash
npm run load                 # 150 students; LOAD_N=300 npm run load for more
```

The script starts a server, signs in N students at once (50 at a time), has them all submit, and probes `/healthz` every 25 ms to detect a frozen server. Latest result on a development machine:

| Step | n | p50 | p95 | Failures |
|---|---|---|---|---|
| Sign in | 150 | 2.5 s | 2.7 s | 0 |
| Submit | 150 | 109 ms | 186 ms | 0 |
| `/healthz` during the test | 195 probes | n/a | 29 ms | n/a |

Targets: zero failures, `/healthz` p95 under 250 ms, submission p95 under 500 ms. Sign-in is slow by design (password hashing) but runs off the main thread. For a large cohort logging in within seconds, set `UV_THREADPOOL_SIZE=8`.

## 10. Security testing (OWASP Top 10 mapping)

| OWASP risk | What is tested | Where |
|---|---|---|
| A01 Broken access control | 401 on every protected route, student cannot reach admin, student cannot rate another semester's course, PRN comes from the session | `api.test.js` |
| A02 Cryptographic failures | Codes stored only as 64-hex scrypt hashes with unique salts, cookies `HttpOnly` and `SameSite=Strict` | `db.test.js`, `api.test.js` |
| A03 Injection | SQL-injection PRN rejected, comment markup stored inert and never in reports | `api.test.js` |
| A04 Insecure design | Anonymity schema, 5-response minimum, results hidden until close, duplicate race (6 simultaneous submits give 1 row) | `api.test.js`, `db.test.js` |
| A05 Misconfiguration | Security headers present, no `X-Powered-By`, source, database, migrations and `.env` not served, path traversal returns 404 | `api.test.js` |
| A06 Vulnerable components | `npm audit --omit=dev --audit-level=high` | CI |
| A07 Authentication failures | PRN and admin lockout, identical error for unknown PRN and wrong code, session rotation, code change signs out other devices | `api.test.js`, `lockout.test.js` |
| A08 Integrity failures | CSRF: missing or foreign `Origin`, non-JSON bodies | `api.test.js` |
| A09 Logging failures | Manual: confirm logs show events but never codes or ratings | Section 12, TC-23 |
| A10 SSRF | No outbound requests are made by the server | n/a |

Manual before launch: run a scan with OWASP ZAP against staging, confirm HTTPS configuration (for example with SSL Labs), and check that the browser shows `Secure` on the cookie.

## 11. Database testing

Automated in `test/db.test.js`:

| Check | Detail |
|---|---|
| Migrations | Version is 2, all tables and indexes exist, running `migrate` twice changes nothing |
| Query plan | The scoring query uses `idx_ratings_course` |
| Integrity | Duplicate `(prn, course)` is rejected by the database itself |
| Anonymity | `ratings` columns are exactly `id, course, answers, comment`. No PRN text appears in any rating row. Ids are random 128-bit values |
| Data limits | A 5000-character comment is stored as 1000 characters |
| Secrets | Roster holds hashes, never plain codes |
| Backups | A backup file opens and has the same row counts as the live database |
| Seed | Refuses in production, creates 40 demo students and enough ratings to publish |

Manual: restore the newest backup into a scratch folder and start the server against it (`DB_PATH=/tmp/restore/feedback.db npm start`) once per term.

## 12. Test cases by feature

| ID | Feature | Scenario | Expected | Automated |
|---|---|---|---|---|
| TC-01 | Sign in | Correct PRN and code | Course list for own semester | Yes |
| TC-02 | Sign in | Wrong code, unknown PRN | Same generic error | Yes |
| TC-03 | Sign in | 6 wrong attempts | Locked for 15 minutes | Yes |
| TC-04 | Sign out | Click Sign out, reload | Back at sign-in | Yes |
| TC-05 | Submit | All 21 answered | Success, course marked Submitted | Yes |
| TC-06 | Submit | Some unanswered | Highlighted, nothing sent | Yes |
| TC-07 | Submit | Same course twice | Blocked | Yes |
| TC-08 | Submit | Other semester's course by direct request | 400 | Yes |
| TC-09 | Submit | After window closed | 403 and notice in the UI | Yes (API) |
| TC-10 | Comment | 1000+ characters, markup | Truncated, shown inert, never exported | Yes |
| TC-11 | Change code | Valid change | Works, other devices signed out | Yes |
| TC-12 | Change code | Mismatch, weak or same code | Clear errors | Yes |
| TC-13 | Delete account | Confirm | Cannot sign in again, ratings remain | Yes |
| TC-14 | Admin sign in | Wrong then right password | Message, then dashboard | Yes |
| TC-15 | Reset code | Existing and unknown PRN | New code once, or error | Yes |
| TC-16 | Participation | After several submissions | Counts match roster and log | Yes |
| TC-17 | Ratings | While window open | Hidden | Yes |
| TC-18 | Ratings | After close, 5+ responses | Exact percentages | Yes |
| TC-19 | Ratings | After close, fewer than 5 | `Hidden (<5)` | Yes |
| TC-20 | CSV | Download both | Correct content, no comments or PRNs | Yes |
| TC-21 | Privacy, Terms, 404 | Open each | Pages load, accessible | Yes |
| TC-22 | Backup | Run backup, restore | Same data | Yes (backup), manual (restore) |
| TC-23 | Logging | Perform sign-in, submit, reset | Events logged, no codes, ratings or comments in logs | Manual |
| TC-24 | Phone use | Complete a submission on a real phone | Comfortable | Manual |

## 13. Bug reporting template

```
Title:        <short, specific>
Severity:     S1 / S2 / S3 / S4
Environment:  staging or production, browser and version, device
Account:      student (semester) or admin  (never paste access codes or passwords)
Steps:        1. ...  2. ...  3. ...
Expected:     ...
Actual:       ...  (screenshot, error reference such as "ref 3f9a12c0", time)
Frequency:    always / sometimes / once
```

| Severity | Definition | Examples | Response |
|---|---|---|---|
| **S1 Critical** | Data exposure, anonymity broken, no one can sign in or submit | A student sees another's rating, ratings linkable to a PRN | Stop the window, fix immediately |
| **S2 High** | Core flow broken for some users, wrong numbers | Percentages wrong, one semester cannot submit | Fix before the next feedback day |
| **S3 Medium** | Feature works with a workaround | Confusing message, layout glitch on one browser | Next release |
| **S4 Low** | Cosmetic | Spacing, wording | When convenient |

## 14. Continuous testing (GitHub Actions)

`.github/workflows/ci.yml` runs on every push and pull request:

1. `npm ci`
2. `npm audit --omit=dev --audit-level=high`
3. `npm test`
4. `npx playwright-core install --with-deps chromium`
5. `npm run test:e2e`
6. `npm run load` (with `LOAD_N=100`)

A failing step blocks the merge. Deploy only from a green build.

## 15. Running tests locally

```bash
npm install
npm test                                  # API, security, database. About 1 minute (password hashing is deliberately slow)
npx playwright-core install chromium      # once
npm run test:e2e                          # browser tests
CHROME_PATH=/path/to/chrome npm run test:e2e   # use an existing Chrome/Chromium instead
npm run load                              # performance
node --test --test-name-pattern="scores are exact" test/api.test.js   # one test
```

Smoke test after a deployment (safe in production, changes nothing):

```bash
curl -fs https://YOUR-HOST/healthz                                        # {"ok":true}
curl -s -o /dev/null -w '%{http_code}\n' https://YOUR-HOST/api/admin/summary   # 401
curl -sI https://YOUR-HOST/ | grep -i -E 'content-security-policy|strict-transport'
```

## 16. Coverage goals and reporting

Line-coverage tooling is not configured, because the server runs in a separate process from the tests. Coverage is tracked by behaviour instead:

| Goal | Measure |
|---|---|
| Every API route has at least one success and one failure test | Review the table in BACKEND.md section 8 against `test/api.test.js` when a route is added |
| Every row in section 12 passes before each feedback window opens | Run the suites, then do the manual rows (TC-23, TC-24) |
| Zero serious or critical accessibility issues | `npm run test:e2e` |
| Zero failures and healthz p95 under 250 ms in the load test | `npm run load` |
| No high or critical dependency vulnerabilities | CI audit step |

Report: attach the output of `npm test`, `npm run test:e2e` and `npm run load` to the launch checklist.

## 17. Known limitations and areas to monitor

- Only Chromium is automated. Firefox, Safari and mobile browsers need the manual checklist.
- Accessibility automation finds roughly a third of real problems. The manual keyboard and screen-reader passes matter.
- Load tests run on one machine against `127.0.0.1`. Real campus Wi-Fi, a proxy, and TLS add latency.
- Sessions and rate limits are in memory, so a restart signs users out and multiple instances are not supported.
- Many students behind one campus NAT address share the per-IP limits (set generously, but monitor during the first live day).
- Anonymity depends on the 5-response rule. A course where only a few students enrol still reveals little privacy even at 5.
- Restore from backup is verified for file integrity in tests, but a full restore drill is manual.
- Whoever administers the host can read the database. Restrict access and protect backups.
