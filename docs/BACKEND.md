# Backend Guide

Implementation guide for the database and server of the Course Feedback Portal (MIT Vishwaprayaag University).

> **Source of truth:** this project has no separate PRD, DESIGN or ARCHITECTURE documents, so this guide is derived from the code (`server.js`, `db.js`, `migrations/`) and `README.md`. Keep them in sync when either changes. Related: [AUTHENTICATION.md](AUTHENTICATION.md), [TESTING.md](TESTING.md).

## 1. Technology stack

| Layer | Choice | Version | Why |
|---|---|---|---|
| Runtime | Node.js | 22 or newer | Built-in test runner, `--env-file`, long-term support |
| HTTP framework | Express | 5.x | Small, async errors reach the error handler |
| Database | SQLite via `better-sqlite3` | 13.x | One file, transactions, online backup, no database server to run for a few thousand students |
| Password hashing | `crypto.scrypt` (built in) | n/a | Memory-hard, no extra dependency |
| Front end | Plain HTML, CSS and JavaScript in `public/` | n/a | No build step. The server serves it as static files |
| Tests | `node:test`, `playwright-core`, `axe-core` | see `package.json` | See [TESTING.md](TESTING.md) |

Runtime dependencies are only `express` and `better-sqlite3`.

## 2. Folder structure

```
feedback-portal/
├── server.js             HTTP server: headers, sessions, rate limits, all API routes, error handler
├── db.js                 Opens the database, runs migrations, hashing helpers, save(), backup()
├── migrations/           Versioned SQL, applied once each, in order
│   ├── 001_init.sql      Tables
│   └── 002_indexes.sql   Indexes
├── courses.json          Courses, instructors, credits (read by the server only)
├── import-roster.js      CLI: load students, generate access codes
├── seed.js               CLI: demo students and ratings (development only)
├── backup.js             CLI: snapshot the database
├── migrate.js            CLI: apply migrations and print the schema version
├── public/               The only folder served to browsers
│   ├── index.html, app.js, style.css, fonts/, logo.png
│   ├── questions.json    Statements and category weights (also read by the server for scoring)
│   └── privacy.html, terms.html, 404.html
├── test/                 Automated tests (see TESTING.md)
├── docs/                 This documentation
├── data/                 Created at run time: feedback.db and backups/ (never commit)
└── .env.example          Environment variable template
```

## 3. Database schema

SQLite file at `data/feedback.db` (or `DB_PATH`). WAL mode is on.

### `roster`: who may sign in

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `prn` | TEXT | PRIMARY KEY | Lower-case PRN or college id |
| `sem` | TEXT | NOT NULL | `III` or `V` |
| `salt` | TEXT | NOT NULL | 16 random bytes, hex |
| `code_hash` | TEXT | NOT NULL | scrypt hash of the access code, 32 bytes, hex |

### `submissions`: WHO has filled a course (no answers)

| Field | Type | Constraints |
|---|---|---|
| `prn` | TEXT | NOT NULL, part of PRIMARY KEY |
| `course` | TEXT | NOT NULL, part of PRIMARY KEY |

The composite primary key is what stops duplicate submissions, even under concurrent requests.

### `ratings`: WHAT was answered (no identity, no timestamp)

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `id` | TEXT | PRIMARY KEY | 128-bit random hex, so row order says nothing about submission order |
| `course` | TEXT | NOT NULL | Course code from `courses.json` |
| `answers` | TEXT | NOT NULL | JSON array of 21 integers (1 to 5). Index 0 is the engagement question, not scored |
| `comment` | TEXT | NOT NULL | Up to 1000 characters, may be empty. Never exported |

### `settings`: key and value

| Field | Type | Notes |
|---|---|---|
| `k` | TEXT PRIMARY KEY | Currently only `closed` |
| `v` | TEXT | `'1'` once the admin closes the feedback window |

`WITHOUT ROWID` is used on all tables, so rows are stored in primary-key order and there is no hidden insertion-order counter.

### Entity-relationship diagram

```mermaid
erDiagram
    ROSTER ||--o{ SUBMISSIONS : "prn (logical link, no foreign key)"
    ROSTER {
        text prn PK
        text sem
        text salt
        text code_hash
    }
    SUBMISSIONS {
        text prn PK
        text course PK
    }
    RATINGS {
        text id PK "random"
        text course
        text answers "JSON, 21 ints"
        text comment
    }
    SETTINGS {
        text k PK
        text v
    }
    SUBMISSIONS }o..o{ RATINGS : "NO link by design (same course code only)"
```

**Design rule:** `ratings` must never gain a column that identifies a student or a time. `test/db.test.js` fails if it does. A foreign key from `submissions` to `roster` is deliberately not declared: account deletion removes both in one transaction.

## 4. Indexing and performance

| Index | Table | Serves |
|---|---|---|
| (primary key) `prn` | roster | Sign-in lookup |
| (primary key) `prn, course` | submissions | Duplicate check, "which courses have I done" |
| `idx_ratings_course` | ratings | Per-course scoring in the admin summary |
| `idx_submissions_course` | submissions | Per-course fill counts |
| `idx_roster_sem` | roster | Total students per semester |

`test/db.test.js` checks with `EXPLAIN QUERY PLAN` that the scoring query uses `idx_ratings_course`. The admin summary reads all ratings once and groups them in memory. With 16 courses and a few thousand responses that takes milliseconds.

## 5. Migrations

Migrations are plain SQL files named `NNN_description.sql` in `migrations/`. The schema version is stored in SQLite's `PRAGMA user_version`. Every time the server or any CLI script opens the database, `db.js` applies the migrations newer than the stored version, each inside a transaction, and logs `{"event":"migrated",...}`.

### Add a change (step by step)

```bash
# 1. Back up first (migrations have no automatic down step)
npm run backup

# 2. Create the next file. Use IF NOT EXISTS where possible so it is safe to re-run
cat > migrations/003_add_example.sql <<'SQL'
ALTER TABLE settings ADD COLUMN note TEXT;
SQL

# 3. Apply it and confirm the version
npm run migrate            # prints: Schema version: 3

# 4. Update the schema section of this document and the tests in test/db.test.js
npm test
```

### Roll back

There is no down migration. Stop the server, copy the last backup from `data/backups/` over `data/feedback.db`, deploy the previous code, and start again.

### Fresh install

Nothing to run. The first start creates the file and applies every migration.

## 6. Seed data

Development only. `seed.js` refuses to run when `NODE_ENV=production`.

```bash
npm run seed                 # 20 demo students per semester: demo-iii-01..20, demo-v-01..20
npm run seed -- --responses  # also adds random ratings (8 per course) so the reports can be tried
```

The command prints the access codes of the first five new demo students. Re-running it adds nothing that already exists. Real students are loaded with `import-roster.js` (see section 14).

## 7. Core backend modules

| File | Key functions | Responsibility |
|---|---|---|
| `db.js` | `migrate()`, `save(prn, course, answers, comment)`, `hashCodeAsync()`, `newCode()`, `backup()` | Database access. `save` writes both stores in one transaction. `hashCodeAsync` hashes off the main thread |
| `server.js` | `start()`, `end()`, `auth(name)` | Session creation, destruction and route protection |
| `server.js` | `bump()`, `over()` | In-memory rate limiting by key (IP, PRN) |
| `server.js` | `summary()` | Builds the participation and rating tables, applies the 5-response rule and the "window closed" rule |
| `server.js` | CSV helpers `csvCell()`, `sendCsv()` | Escapes quotes, neutralises spreadsheet formulas |
| `import-roster.js` | n/a | Creates students from `prn,sem` CSV, writes one-time credentials file |
| `backup.js` | n/a | Calls `backup()`. The server also calls it at start and every 24 hours |

## 8. API endpoints and their database use

All bodies are JSON. All writes need a same-origin `Origin` header and `Content-Type: application/json`. Replies under `/api/` carry `Cache-Control: no-store`.

| Method and path | Auth | Reads | Writes | Purpose |
|---|---|---|---|---|
| `GET /healthz` | none | `SELECT 1` | none | Uptime probe |
| `POST /api/login` | none | `roster` | none | Student sign-in, sets `sid` cookie |
| `POST /api/logout` | session | none | none | Ends the student session |
| `GET /api/me` | student | `submissions`, `settings` | none | Current student, courses of their semester, done list |
| `POST /api/submit` | student | `settings` | `submissions` + `ratings` (one transaction) | Submit feedback for one course |
| `POST /api/account/change-code` | student | `roster` | `roster` | Student changes own access code |
| `POST /api/account/delete` | student | none | `submissions`, `roster` | Student deletes own account |
| `POST /api/admin/login` | none | none | none | Admin sign-in, sets `asid` cookie |
| `POST /api/admin/logout` | admin | none | none | Ends the admin session |
| `GET /api/admin/summary` | admin | `roster`, `submissions`, `ratings`, `settings` | none | Both report tables as JSON |
| `GET /api/admin/participation.csv` | admin | same as summary | none | Participation download |
| `GET /api/admin/rating_summary.csv` | admin | same as summary | none | Ratings download |
| `POST /api/admin/reset-code` | admin | `roster` | `roster` | New access code for a student |
| `POST /api/admin/close` | admin | none | `settings` | Close window, publish ratings |

Example, submit feedback:

```http
POST /api/submit
{ "course": "SC3211", "answers": [5,4,4,5,3,4,4,5,4,4,3,5,4,4,5,4,4,3,5,4,4], "comment": "" }

200 { "ok": true }
400 { "error": "Answer all questions with a rating from 1 to 5." }
409 { "error": "You have already submitted feedback for this course." }
403 { "error": "The feedback window is closed." }
```

## 9. Business logic and data flow

**Sign in.** Normalise PRN and code, check rate limits, look up the roster row, hash the supplied code with the stored salt (a dummy salt if the PRN is unknown, so timing is the same), compare in constant time, create a session.

**Submit feedback.**

```
browser ──answers──▶ validate (course belongs to student's semester, 21 integers 1..5, comment ≤ 1000)
                      │
                      ▼  one SQLite transaction
          INSERT submissions(prn, course)      ← fails with 409 if already there
          INSERT ratings(random id, course, answers, comment)
```

The PRN is taken from the session, never from the request body.

**Scoring.** For each course and each category A to E: `mean` is the average of that category's statements over all responses. `category % = mean / 5 × 100`. `overall % = Σ(weight × mean / 5)` with weights A 10, B 25, C 30, D 25, E 10 (from `public/questions.json`). Statement 0 is ignored.

**Publishing rule.** A course shows numbers only if the window is closed **and** it has 5 or more responses. Otherwise the cell reads `After window closes` or `Hidden (<5)`. This prevents inferring one student's rating from a change in the average.

**Reset code, change code.** Generate or accept a new code, new random salt, store the hash, delete the student's other sessions. Admin reset also clears the PRN lockout.

**Delete account.** One transaction removes the student's `submissions` and `roster` rows. Ratings stay, because nothing links them to the student.

## 10. Error handling and logging

| Status | Meaning |
|---|---|
| 400 | Validation failed or malformed JSON or body too large |
| 401 | Not signed in, session expired, wrong credentials |
| 403 | Cross-origin write, window closed, wrong current code |
| 404 | Unknown route (JSON for `/api/*`, the custom page otherwise) |
| 409 | Duplicate submission |
| 415 | Write that is not JSON |
| 429 | Rate limit or lockout |
| 500 | Unexpected error. The user sees a short reference, never a stack trace |

Logs are one JSON object per line on standard output, so any host can collect them.

| Log line | Fields |
|---|---|
| Every `/api/*` request | `t, m` (method), `p` (path), `s` (status), `ms` |
| Events | `login_fail`, `admin_login` (`ok`), `admin_reset_code` (`prn`), `window_closed`, `code_changed`, `migrated` |
| Server error | `ref, time, method, path, error`. The same `ref` is shown to the user |

Never logged: request bodies, access codes, ratings, comments, cookies, IP addresses. The only student identifier that can appear is the PRN in `admin_reset_code`, as an audit trail of an admin action.

## 11. Data validation and sanitisation

| Input | Rule | Where |
|---|---|---|
| PRN | Trimmed, lower-cased, max 40 characters. Used only in parameterised queries | `server.js`, `import-roster.js` (`^[a-z0-9._@-]{3,40}$`) |
| Access code | Trimmed, upper-cased, max 32 characters | `server.js` |
| New access code | 10 to 32 characters, at least 4 distinct characters, different from current | `server.js` |
| Course | Must exist in `courses.json` for the student's semester | `server.js` |
| Answers | Array of exactly 21 integers, each 1 to 5 | `server.js` |
| Comment | String, trimmed, cut to 1000 characters. Stored as text, escaped when displayed | `server.js` |
| Request body | JSON only, 20 KB maximum | Express JSON parser |
| SQL | Prepared statements only, no string building | `server.js`, `db.js` |
| Output | All dynamic text is HTML-escaped in `public/app.js` | `esc()` |
| CSV | Cells starting with `=`, `+` or `@` are prefixed with `'` | `csvCell()` |

The browser repeats the simple checks for quick feedback. The server is the real check.

## 12. Scalability considerations

| Topic | Today | If it grows |
|---|---|---|
| Database | SQLite, one writer. Comfortable for thousands of students | Move to PostgreSQL. SQL is plain, so the queries port easily |
| Sessions and rate limits | In memory, single instance | Redis. Required before running more than one server instance |
| Password hashing | Asynchronous scrypt on the thread pool. 150 simultaneous sign-ins finish in about 3 seconds while `/healthz` stays under 30 ms (p95) | Set `UV_THREADPOOL_SIZE=8` on a multi-core host |
| Query speed | Indexes on `course` and `sem` | Add an index per new filter column |
| Caching | None needed. The summary is cheap | Cache `summary()` until the next submission |
| Pagination | Not needed. Reports have one row per course (16) | Use keyset pagination (`WHERE id > ? LIMIT n`) for any future list of students or comments |
| Backups | Online snapshot every 24 hours, 14 kept | Copy off-site daily, snapshot before each deploy |

## 13. Environment variables

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `ADMIN_PASSWORD` | yes | none | Admin password, at least 12 characters. The server refuses to start without it |
| `NODE_ENV` | production: yes | none | `production` turns on `Secure` cookies and HSTS. Requires HTTPS |
| `PORT` | no | 3000 | Listening port (`0` picks a free one) |
| `TRUST_PROXY` | behind a proxy: yes | off | Set to `1` so the real client IP is used for rate limiting |
| `DB_PATH` | no | `data/feedback.db` | Database file. Must be on persistent disk in production |
| `BACKUP_DIR` | no | `<db folder>/backups` | Where snapshots go |
| `UV_THREADPOOL_SIZE` | no | 4 | Parallel hashing capacity |

## 14. Run and test locally

```bash
npm install
cp .env.example .env            # then set ADMIN_PASSWORD (12+ characters) and NODE_ENV=development
npm run dev                     # http://localhost:3000   (or: ADMIN_PASSWORD='...' npm start)

# students
printf 'prn,sem\n2201001,V\n2301002,III\n' > roster.csv
node import-roster.js roster.csv        # writes credentials-<time>.csv, give each code privately, then delete it
npm run seed -- --responses             # or: demo data instead

# tests
npm test                                # API, security, database (about 1 minute)
npx playwright-core install chromium    # once
npm run test:e2e                        # browser, phone layout, accessibility
npm run load                            # peak-hour simulation
```

Quick manual check:

```bash
curl -s localhost:3000/healthz                                # {"ok":true}
curl -si -X POST localhost:3000/api/login \
  -H 'Content-Type: application/json' -H 'Origin: http://localhost:3000' \
  -d '{"prn":"demo-v-01","code":"WRONGCODE1"}'                # 401 {"error":"Invalid PRN or access code."}
```
