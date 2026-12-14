import React, { useState, useEffect, useCallback } from 'react';
import { api, downloadFile } from '../api';

const CATN = ['Regularity', 'Planning', 'Effectiveness', 'Assessment', 'Support'];
const deptOf = sem => (sem.includes('-') ? sem.split('-')[0] : 'IT');
const semNumOf = sem => (sem.includes('-') ? sem.split('-').slice(1).join('-') : sem);
const matchSems = (sems, d, s) => sems.filter(m => (!d || deptOf(m) === d) && (!s || semNumOf(m) === s));

function DeptSemFilter({ idPrefix, sems, dept, setDept, sem, setSem }) {
  const depts = [...new Set(sems.map(deptOf))];
  const semNums = [...new Set(sems.filter(m => !dept || deptOf(m) === dept).map(semNumOf))];
  return (
    <>
      <label className="f" style={{ maxWidth: 180, marginBottom: 0 }}>
        Department
        <select
          id={`${idPrefix}dept`}
          value={dept}
          onChange={e => {
            const next = e.target.value;
            setDept(next);
            if (sem && !sems.some(m => (!next || deptOf(m) === next) && semNumOf(m) === sem)) setSem('');
          }}
        >
          <option value="">All departments</option>
          {depts.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
      </label>
      <label className="f" style={{ maxWidth: 180, marginBottom: 0 }}>
        Semester
        <select id={`${idPrefix}sem`} value={sem} onChange={e => setSem(e.target.value)}>
          <option value="">All semesters</option>
          {semNums.map(n => <option key={n} value={n}>Semester {n}</option>)}
        </select>
      </label>
    </>
  );
}

function Bar({ pct, label }) {
  const w = Math.max(0, Math.min(100, +pct || 0));
  return (
    <div className="bt" role="img" aria-label={label}>
      <i style={{ width: `${w}%` }} />
    </div>
  );
}

function DataTable({ rows, label }) {
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label={label}>
      <table>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (i === 0 ? <th key={j}>{v}</th> : <td key={j}>{v}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CsvRow({ base, label, sems }) {
  const fname = (base.split('/').pop() || 'export.csv');
  return (
    <p className="csv-row">
      <button type="button" className="btn pri" onClick={() => downloadFile(base, fname)}>{label}</button>{' '}
      {sems.map(m => (
        <React.Fragment key={m}>
          <button
            type="button"
            className="btn"
            onClick={() => downloadFile(`${base}?sem=${encodeURIComponent(m)}`, fname.replace(/\.csv$/, `-sem-${m}.csv`))}
          >
            Sem {m} CSV
          </button>{' '}
        </React.Fragment>
      ))}
    </p>
  );
}

export default function AdminView() {
  const [data, setData] = useState(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [loginMsg, setLoginMsg] = useState('');
  const [loadErr, setLoadErr] = useState('');
  const [loading, setLoading] = useState(true);

  const [adminId, setAdminId] = useState('');
  const [password, setPassword] = useState('');
  const [loginErr, setLoginErr] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwMsg, setPwMsg] = useState(null);
  const [changingPw, setChangingPw] = useState(false);

  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearMsg, setClearMsg] = useState('');
  const [partDept, setPartDept] = useState('');
  const [partSem, setPartSem] = useState('');
  const [rateDept, setRateDept] = useState('');
  const [rateSem, setRateSem] = useState('');
  const [studDept, setStudDept] = useState('');
  const [studentFilter, setStudentFilter] = useState('');
  const [semFilter, setSemFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const loadSummary = useCallback(async (msg = '') => {
    setLoading(true);
    setLoadErr('');
    try {
      const d = await api('/api/admin/summary');
      setData(d);
      setNeedLogin(false);
    } catch (ex) {
      if (ex.status === 401) {
        setNeedLogin(true);
        setLoginMsg(msg);
      } else {
        setLoadErr(ex.message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  async function handleAdminLogin(e) {
    e.preventDefault();
    const id = adminId.trim();
    if (!id) { setLoginErr('Enter your admin ID.'); return; }
    setSigningIn(true);
    setLoginErr('');
    try {
      await api('/api/admin/login', { id, password });
      setPassword('');
      await loadSummary();
    } catch (ex) {
      setLoginErr(ex.message);
    } finally {
      setSigningIn(false);
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    if (!curPw) { setPwMsg({ error: 'Enter your current password.' }); return; }
    if (newPw.length < 12) { setPwMsg({ error: 'New password must be at least 12 characters.' }); return; }
    if (newPw !== confirmPw) { setPwMsg({ error: 'New passwords do not match.' }); return; }
    setChangingPw(true);
    setPwMsg(null);
    try {
      await api('/api/admin/change-password', { current: curPw, next: newPw });
      setCurPw('');
      setNewPw('');
      setConfirmPw('');
      setPwMsg({ ok: 'Admin password updated.' });
    } catch (ex) {
      if (ex.status === 401) return loadSummary('Your session expired. Please sign in again.');
      setPwMsg({ error: ex.message });
    } finally {
      setChangingPw(false);
    }
  }

  async function handleLogout(e) {
    e.preventDefault();
    try { await api('/api/admin/logout', {}); } catch {}
    await loadSummary();
  }

  async function handleCloseWindow() {
    try { await api('/api/admin/close', {}); } catch {}
    setConfirmClose(false);
    await loadSummary();
  }

  async function handleReopenWindow() {
    try { await api('/api/admin/reopen', {}); } catch {}
    setConfirmReopen(false);
    await loadSummary();
  }

  async function handleClearFeedback() {
    setClearing(true);
    setClearMsg('');
    try {
      await api('/api/admin/clear-feedback', {});
      setConfirmClear(false);
      await loadSummary();
      setClearMsg('All feedback and ratings have been deleted.');
    } catch (ex) {
      if (ex.status === 401) return loadSummary('Your session expired. Please sign in again.');
      setClearMsg(ex.message);
    } finally {
      setClearing(false);
    }
  }

  if (loading) return <div className="panel loading">Loading&hellip;</div>;
  if (loadErr) return <div className="panel err">{loadErr}</div>;

  if (needLogin || !data) {
    return (
      <form className="panel narrow" onSubmit={handleAdminLogin}>
        <h2>Admin sign in</h2>
        {loginMsg && <div className="notice">{loginMsg}</div>}
        <label className="f">
          Admin ID
          <input
            id="aid"
            type="text"
            autoComplete="username"
            autoCapitalize="off"
            value={adminId}
            onChange={e => setAdminId(e.target.value)}
          />
        </label>
        <label className="f">
          Password
          <input
            id="pw"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
        </label>
        <button className="btn pri" id="go" type="submit" disabled={signingIn}>
          {signingIn ? 'Signing in\u2026' : 'Sign in'}
        </button>
        <div id="e" className="err">{loginErr}</div>
      </form>
    );
  }

  const P = data.P.slice(1);
  const S = data.S.slice(1);
  const sems = [...new Set(P.map(r => r[0]))];
  const visiblePartSems = matchSems(sems, partDept, partSem);
  const filteredP = P.filter(r => visiblePartSems.includes(r[0]));
  const visibleRateSems = matchSems(sems, rateDept, rateSem);
  const filteredS = S.filter(r => visibleRateSems.includes(r[0]));
  const visibleStudSems = matchSems(sems, studDept, semFilter);
  const rosterTotal = Object.values(Object.fromEntries(P.map(r => [r[0], r[4]]))).reduce((a, b) => a + b, 0);
  const possible = P.reduce((a, r) => a + r[4], 0);
  const filled = P.reduce((a, r) => a + r[5], 0);
  const stats = [
    [rosterTotal, 'Students on roster'],
    [filled, `Feedback forms submitted of ${possible}`],
    [(possible ? (filled / possible) * 100 : 0).toFixed(1) + '%', 'Overall completion'],
    [data.closed ? 'Closed' : 'Open', 'Feedback window']
  ];

  const hasRatings = filteredS.some(r => /^\d/.test(r[10]));
  const W = 720, L = 190, R = 70, T = 26, B = 24, rowH = 26, H = T + B + filteredS.length * rowH, pw = W - L - R;
  const maxV = hasRatings ? 100 : Math.max(data.min * 2, ...filteredS.map(r => +r[4] || 0), 10);
  const ticks = hasRatings ? [0, 25, 50, 75, 100] : [0, data.min, maxV];
  const plotTitle = hasRatings
    ? 'Overall subject rating (%)'
    : 'Responses collected';

  const q = studentFilter.trim().toLowerCase();
  const allStudents = (data.ST || []).slice(1);
  const studentRows = allStudents.filter(r =>
    (!studDept || deptOf(r[2]) === studDept) &&
    (!semFilter || semNumOf(r[2]) === semFilter) &&
    (!statusFilter || r[4] === statusFilter) &&
    (!q || r.some(v => String(v).toLowerCase().includes(q)))
  );

  return (
    <>
      <div className="who">
        Signed in as admin ({data.adminId || 'admin'})
        <a href="#" id="aout" onClick={handleLogout}>Sign out</a>
      </div>

      {!data.roster && (
        <div className="notice">
          No students have been loaded yet. Run <b>node import-roster.js roster.csv</b> on the server.
        </div>
      )}

      <div className="stats">
        {stats.map(([val, lbl]) => (
          <div className="stat" key={lbl}>
            <b>{val}</b>
            <span>{lbl}</span>
          </div>
        ))}
      </div>

      <div className="panel">
        <h2>Feedback window <span>{data.closed ? 'Closed' : 'Open'}</span></h2>
        {data.closed ? (
          <>
            <p className="note">Submissions are closed and rating summaries are published below.</p>
            <div id="rw">
              {!confirmReopen ? (
                <button className="btn pri" id="reopen" onClick={() => setConfirmReopen(true)}>
                  Open submissions again
                </button>
              ) : (
                <>
                  <span className="err">Open submissions so students can fill feedback again?</span>{' '}
                  <button className="btn pri" id="yes-reopen" onClick={handleReopenWindow}>Yes, open submissions</button>{' '}
                  <button className="btn" id="no-reopen" onClick={() => setConfirmReopen(false)}>Cancel</button>
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <p className="note">
              Rating summaries stay hidden while the window is open, so that averages cannot be used to work out an individual rating. Close the window to stop submissions and publish results.
            </p>
            <div id="cw">
              {!confirmClose ? (
                <button className="btn" id="cl" onClick={() => setConfirmClose(true)}>
                  Close window and publish results
                </button>
              ) : (
                <>
                  <span className="err">Close the window for all students?</span>{' '}
                  <button className="btn pri" id="yes" onClick={handleCloseWindow}>Yes, close it</button>{' '}
                  <button className="btn" id="no" onClick={() => setConfirmClose(false)}>Cancel</button>
                </>
              )}
            </div>
          </>
        )}
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
          {!confirmClear ? (
            <button className="btn danger" id="clear-fb" onClick={() => { setConfirmClear(true); setClearMsg(''); }}>
              Delete all feedback
            </button>
          ) : (
            <>
              <span className="err">Delete all submitted feedback and ratings? Students on the roster will remain.</span>{' '}
              <button className="btn danger pri" id="yes-clear" disabled={clearing} onClick={handleClearFeedback}>
                {clearing ? 'Deleting\u2026' : 'Yes, delete all feedback'}
              </button>{' '}
              <button className="btn" id="no-clear" disabled={clearing} onClick={() => setConfirmClear(false)}>
                Cancel
              </button>
            </>
          )}
          {clearMsg && <div className="notice" style={{ marginTop: 10 }}>{clearMsg}</div>}
        </div>
      </div>

      <div className="panel">
        <h2>1. Participation <span>counts only</span></h2>
        <div className="row2" style={{ alignItems: 'end', marginBottom: 10, flexWrap: 'wrap', gap: 10 }}>
          <DeptSemFilter idPrefix="p" sems={sems} dept={partDept} setDept={setPartDept} sem={partSem} setSem={setPartSem} />
          {(partDept || partSem) && (
            <button type="button" className="btn" onClick={() => { setPartDept(''); setPartSem(''); }}>
              Clear
            </button>
          )}
        </div>
        {visiblePartSems.length ? visiblePartSems.map(m => (
          <React.Fragment key={m}>
            <h3 className="sem">{deptOf(m)} &middot; Semester {semNumOf(m)}</h3>
            {filteredP.filter(r => r[0] === m).map(r => (
              <div className="br" key={r[1]}>
                <div className="bl"><b>{r[2]}</b><span>{r[1]} &middot; {r[3]}</span></div>
                <Bar pct={r[7]} label={`${r[7]} percent filled`} />
                <div className="bv">{r[5]} of {r[4]} <small>{r[7]}%</small></div>
              </div>
            ))}
          </React.Fragment>
        )) : (
          <p className="note">No matching participation records.</p>
        )}
        <details>
          <summary>Show table</summary>
          <DataTable rows={[data.P[0], ...filteredP]} label="Participation table" />
        </details>
        <CsvRow base="/api/admin/participation.csv" label="Download participation CSV (All)" sems={visiblePartSems} />
      </div>

      <div className="panel">
        <h2>2. Subject ratings</h2>
        <div className="row2" style={{ alignItems: 'end', marginBottom: 10, flexWrap: 'wrap', gap: 10 }}>
          <DeptSemFilter idPrefix="r" sems={sems} dept={rateDept} setDept={setRateDept} sem={rateSem} setSem={setRateSem} />
          {(rateDept || rateSem) && (
            <button type="button" className="btn" onClick={() => { setRateDept(''); setRateSem(''); }}>
              Clear
            </button>
          )}
        </div>
        {filteredS.length > 0 && (
          <div className="plot-wrap">
            <div className="plot-title">{plotTitle}</div>
            <svg viewBox={`0 0 ${W} ${H}`} className="plot" role="img" aria-label={plotTitle}>
              {ticks.map(v => {
                const x = L + (v / maxV) * pw;
                const isDash = false;
                return (
                  <g key={v}>
                    <line
                      x1={x} y1={T - 4} x2={x} y2={H - B}
                      stroke={isDash ? 'var(--o)' : '#eadfdf'}
                      strokeDasharray={isDash ? '4 3' : undefined}
                      strokeWidth="1"
                    />
                    <text x={x} y={T - 9} textAnchor="middle" fontSize="11" fill="#6b5d5d">
                      {v}{hasRatings ? '%' : ''}
                    </text>
                  </g>
                );
              })}
              {filteredS.map((r, i) => {
                const y = T + i * rowH;
                const val = hasRatings ? (/^\d/.test(r[10]) ? +r[10] : 0) : (+r[4] || 0);
                const bw = Math.max(0, Math.min(pw, (val / maxV) * pw));
                const rawLbl = `${r[1]} ${r[2]}`;
                const lbl = rawLbl.slice(0, 26) + (rawLbl.length > 26 ? '\u2026' : '');
                const valTxt = hasRatings
                  ? (/^\d/.test(r[10]) ? `${r[10]}% (${r[4]})` : `0 (${r[4]})`)
                  : `${r[4]} resp`;
                const fill = hasRatings
                  ? (/^\d/.test(r[10]) ? 'var(--m)' : '#d9cece')
                  : (val >= data.min ? 'var(--m)' : 'var(--o)');
                return (
                  <g key={`${r[0]}-${r[1]}`}>
                    <text x={L - 8} y={y + 16} textAnchor="end" fontSize="11.5" fill="#2b1f1f">{lbl}</text>
                    <rect x={L} y={y + 5} width={pw} height="14" rx="4" fill="#efe6e6" />
                    <rect x={L} y={y + 5} width={bw} height="14" rx="4" fill={fill} />
                    <text x={L + pw + 8} y={y + 16} fontSize="11.5" fill="#4a3d3d">{valTxt}</text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        {visibleRateSems.length ? visibleRateSems.map(m => (
          <React.Fragment key={m}>
            <h3 className="sem">{deptOf(m)} &middot; Semester {semNumOf(m)}</h3>
            <div className="rcs">
              {filteredS.filter(r => r[0] === m).map(r => (
                !/^\d/.test(r[10]) ? (
                  <div className="rc off" key={`${r[0]}-${r[1]}`}>
                    <div className="rt">{r[2]}</div>
                    <div className="rs">{r[1]} &middot; {r[3]}</div>
                    <div className="hid">{r[5]}</div>
                    <div className="rs">{r[4]} response{r[4] === 1 ? '' : 's'}</div>
                  </div>
                ) : (
                  <div className="rc" key={`${r[0]}-${r[1]}`}>
                    <div className="rt">{r[2]}</div>
                    <div className="rs">{r[1]} &middot; {r[3]}</div>
                    <div className="big">{r[10]}<small>%</small></div>
                    <div className="rs">{r[4]} response{r[4] === 1 ? '' : 's'}</div>
                    {CATN.map((c, i) => (
                      <div className="mb" key={c}>
                        <span>{c}</span>
                        <Bar pct={r[5 + i]} label={`${c} ${r[5 + i]} percent`} />
                        <span>{r[5 + i]}</span>
                      </div>
                    ))}
                  </div>
                )
              ))}
            </div>
          </React.Fragment>
        )) : (
          <p className="note">No matching rating records.</p>
        )}
        <details>
          <summary>Show table</summary>
          <DataTable rows={[data.S[0], ...filteredS]} label="Rating summary table" />
        </details>
        <CsvRow base="/api/admin/rating_summary.csv" label="Download rating summary CSV (All)" sems={visibleRateSems} />
        <p className="note">
          Category % = mean score / 5 x 100. Overall = A 10% + B 25% + C 30% + D 25% + E 10%. Question 0 is excluded. No individual ratings or comments are exported.
        </p>
      </div>

      <div className="panel">
        <h2>3. Students <span>Showing {studentRows.length} of {allStudents.length} on roster</span></h2>
        <div className="row2" style={{ alignItems: 'end', marginBottom: 10, flexWrap: 'wrap', gap: 10 }}>
          <label className="f" style={{ maxWidth: 280, marginBottom: 0 }}>
            Search
            <input
              id="sf"
              placeholder="Search by PRN or name"
              autoComplete="off"
              value={studentFilter}
              onChange={e => setStudentFilter(e.target.value)}
            />
          </label>
          <DeptSemFilter idPrefix="s" sems={sems} dept={studDept} setDept={setStudDept} sem={semFilter} setSem={setSemFilter} />
          <label className="f" style={{ maxWidth: 180, marginBottom: 0 }}>
            Status
            <select id="sstat" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="Completed">Completed</option>
              <option value="In progress">In progress</option>
              <option value="Not started">Not started</option>
            </select>
          </label>
          {(studentFilter || studDept || semFilter || statusFilter) && (
            <button
              type="button"
              className="btn"
              onClick={() => { setStudentFilter(''); setStudDept(''); setSemFilter(''); setStatusFilter(''); }}
            >
              Clear
            </button>
          )}
        </div>
        <div id="stbl">
          {studentRows.length ? (
            <DataTable rows={[data.ST[0], ...studentRows]} label="Student list" />
          ) : (
            <p className="note">No matching students.</p>
          )}
        </div>
        <CsvRow base="/api/admin/students.csv" label="Download students CSV (All)" sems={visibleStudSems} />
      </div>

      <form className="panel" onSubmit={handleChangePassword}>
        <h2>Change admin password</h2>
        <label className="f" style={{ maxWidth: 360 }}>
          Current password
          <input
            type="password"
            autoComplete="current-password"
            value={curPw}
            onChange={e => setCurPw(e.target.value)}
          />
        </label>
        <label className="f" style={{ maxWidth: 360 }}>
          New password (min 12 characters)
          <input
            type="password"
            autoComplete="new-password"
            value={newPw}
            onChange={e => setNewPw(e.target.value)}
          />
        </label>
        <label className="f" style={{ maxWidth: 360 }}>
          Confirm new password
          <input
            type="password"
            autoComplete="new-password"
            value={confirmPw}
            onChange={e => setConfirmPw(e.target.value)}
          />
        </label>
        <button className="btn" type="submit" disabled={changingPw}>
          {changingPw ? 'Updating\u2026' : 'Change password'}
        </button>
        {pwMsg?.error && <div className="err" role="alert">{pwMsg.error}</div>}
        {pwMsg?.ok && <div className="notice" style={{ marginTop: 10 }}>{pwMsg.ok}</div>}
      </form>
    </>
  );
}
