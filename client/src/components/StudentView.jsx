import React, { useState, useRef } from 'react';
import { api } from '../api';

export default function StudentView({ qs, me, setMe, note, setNote }) {
  const [prn, setPrn] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [invalidField, setInvalidField] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const [selectedCode, setSelectedCode] = useState('');
  const [electiveChoices, setElectiveChoices] = useState({});
  const [flash, setFlash] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [delErr, setDelErr] = useState('');

  const [answers, setAnswers] = useState({});
  const [missing, setMissing] = useState([]);
  const [comment, setComment] = useState('');
  const [submitErr, setSubmitErr] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const prnRef = useRef(null);
  const pwRef = useRef(null);
  const formRef = useRef(null);

  async function handleLogin(e) {
    e.preventDefault();
    const p = prn.trim();
    setInvalidField('');
    if (!/^[a-z0-9._@-]{3,40}$/i.test(p)) {
      setInvalidField('prn');
      setErr('Enter your PRN (letters and numbers only).');
      prnRef.current?.focus();
      return;
    }
    if (!password) {
      setInvalidField('password');
      setErr('Enter your password.');
      pwRef.current?.focus();
      return;
    }
    setSigningIn(true);
    setErr('');
    try {
      const data = await api('/api/login', { prn: p, password });
      setMe(data);
      setPassword('');
      setNote('');
      setSelectedCode('');
      setFlash('');
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setSigningIn(false);
    }
  }

  async function handleLogout(e) {
    e.preventDefault();
    try { await api('/api/logout', {}); } catch {}
    setMe(null);
    setSelectedCode('');
    setConfirmDelete(false);
  }

  async function handleDelete() {
    setDeleting(true);
    setDelErr('');
    try {
      await api('/api/account/delete', {});
      setMe(null);
      setNote('Your account has been deleted.');
      setConfirmDelete(false);
    } catch (ex) {
      setDelErr(ex.message);
    } finally {
      setDeleting(false);
    }
  }

  function pickCourse(code) {
    setSelectedCode(code);
    setFlash('');
    setConfirmDelete(false);
    setAnswers({});
    setMissing([]);
    setComment('');
    setSubmitErr('');
    if (window.innerWidth < 760) formRef.current?.scrollIntoView({ behavior: 'smooth' });
  }

  function setAnswer(idx, val) {
    setAnswers(prev => ({ ...prev, [idx]: val }));
    setMissing(prev => prev.filter(i => i !== idx));
  }

  async function handleSubmit(course) {
    const N = qs.q.length;
    const ans = qs.q.map((_, i) => answers[i] || 0);
    const miss = ans.map((v, i) => (v ? -1 : i)).filter(i => i >= 0);
    if (miss.length) {
      setMissing(miss);
      setSubmitErr(`${miss.length} question${miss.length > 1 ? 's' : ''} still unanswered (highlighted).`);
      document.getElementById('r' + miss[0])?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setSubmitting(true);
    setSubmitErr('');
    try {
      await api('/api/submit', { course: course.code, answers: ans, comment });
      setMe(prev => ({ ...prev, done: [...prev.done, course.code] }));
      setSelectedCode('');
      setFlash(`Feedback for ${course.title} submitted.`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (ex) {
      if (ex.status === 401) {
        setMe(null);
        setNote('Your session expired. Please sign in again.');
        return;
      }
      if (ex.status === 409) {
        setMe(prev => ({ ...prev, done: [...prev.done, course.code] }));
        setSelectedCode('');
        return;
      }
      setSubmitErr(ex.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (!me) {
    return (
      <form className="panel narrow" onSubmit={handleLogin} noValidate>
        <h2>Sign in to give feedback</h2>
        {note && <div className="notice">{note}</div>}

        <label className="f">
          PRN
          <input
            ref={prnRef}
            id="prn"
            value={prn}
            onChange={e => setPrn(e.target.value)}
            aria-invalid={invalidField === 'prn' || undefined}
            autoComplete="username"
            autoCapitalize="off"
            maxLength={40}
          />
        </label>
        <label className="f">
          Password
          <input
            ref={pwRef}
            id="spw"
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            aria-invalid={invalidField === 'password' || undefined}
            autoComplete="current-password"
            maxLength={128}
          />
        </label>
        <div className="notice">
          Sign in with your PRN and password. Your PRN is used only to load your semester courses and prevent duplicate submissions, and is never stored with your ratings.
        </div>
        <button className="btn pri" id="go1" type="submit" disabled={signingIn}>
          {signingIn ? 'Signing in\u2026' : 'Sign in'}
        </button>
        <div id="e1" className="err" role="alert">{err}</div>
        <p className="note" style={{ marginTop: 14 }}>
          By signing in you accept the <a href="terms.html">Terms</a> and <a href="privacy.html">Privacy Policy</a>.
        </p>
      </form>
    );
  }

  const GROUP_META = {
    PE: { label: 'Specialization (choose PE-1 or PE-2)', placeholder: 'Select PE-1 or PE-2' },
    OE: { label: 'Open Elective (choose OE-1 or OE-2)', placeholder: 'Select OE-1 or OE-2' }
  };
  const isDone = c => me.done.includes(c.code);
  const list = me.courses || [];
  const coreCourses = list.filter(c => !c.electiveGroup);
  const groupKeys = [...new Set(list.map(c => c.electiveGroup).filter(Boolean))];
  const groupCourses = Object.fromEntries(groupKeys.map(g => [g, list.filter(c => c.electiveGroup === g)]));
  const groupSubmitted = Object.fromEntries(groupKeys.map(g => [g, groupCourses[g].find(isDone)]));
  const activeGroupCode = Object.fromEntries(groupKeys.map(g => [g, groupSubmitted[g] ? groupSubmitted[g].code : (electiveChoices[g] || '')]));
  const visibleList = [
    ...coreCourses,
    ...groupKeys.flatMap(g => groupCourses[g].filter(c => c.code === activeGroupCode[g]))
  ];
  const totalRequired = coreCourses.length + groupKeys.length;
  const done = visibleList.filter(isDone).length;
  const activeCourse = visibleList.find(c => c.code === selectedCode);
  const N = qs.q.length;
  const answeredCount = Object.keys(answers).length;
  const groups = [['0', 'About you (not part of the evaluation)'], ...qs.cats.map(k => [k.k, `${k.k}. ${k.name}`])];

  return (
    <>
      <div className="who">
        Signed in as <b>{me.name ? `${me.name} (${me.prn})` : me.prn}</b> &middot; Semester {me.sem}
        <a href="#" id="out" onClick={handleLogout}>Sign out</a>
        <a href="#" id="del" onClick={e => { e.preventDefault(); setSelectedCode(''); setConfirmDelete(true); }}>Delete my account</a>
      </div>
      <div className="grid">
        <aside className="panel">
          <h2>Your courses <span>{done} of {totalRequired} submitted</span></h2>
          <div className="bt side" role="img" aria-label={`${done} of ${totalRequired} submitted`}>
            <i style={{ width: `${totalRequired ? (done / totalRequired) * 100 : 0}%` }} />
          </div>
          {groupKeys.map(g => {
            if (groupSubmitted[g]) return null;
            const meta = GROUP_META[g] || { label: `${g} Elective (choose one)`, placeholder: `Select ${g}` };
            return (
              <div key={g} style={{ padding: '10px 18px 2px' }}>
                <label className="f" style={{ marginBottom: 6 }}>
                  {meta.label}
                  <select
                    id={`${g.toLowerCase()}-pick`}
                    value={activeGroupCode[g]}
                    onChange={e => {
                      const next = e.target.value;
                      setElectiveChoices(prev => ({ ...prev, [g]: next }));
                      if (groupCourses[g].some(c => c.code === selectedCode)) setSelectedCode('');
                    }}
                  >
                    <option value="">{meta.placeholder}</option>
                    {groupCourses[g].map(c => (
                      <option key={c.code} value={c.code}>{c.title}</option>
                    ))}
                  </select>
                </label>
              </div>
            );
          })}
          <ul className="cl">
            {visibleList.map(c => (
              <li key={c.code}>
                <button
                  type="button"
                  data-c={c.code}
                  className={c.code === selectedCode ? 'on' : ''}
                  onClick={() => pickCourse(c.code)}
                >
                  <span className="ct">{c.title}</span>
                  <span className="cm">{c.code} &middot; {c.instructor}</span>
                  <span className={`st ${isDone(c) ? 'd' : ''}`}>
                    {isDone(c) ? '\u2713 Submitted' : 'Pending'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section id="form" ref={formRef}>
          {confirmDelete ? (
            <div className="panel">
              <h2>Delete my account</h2>
              <p>
                This removes your PRN, password and the record of which courses you submitted. Ratings you already
                submitted stay, because they are anonymous and cannot be linked to you. You cannot sign in again unless
                the department adds you back.
              </p>
              <button className="btn danger pri" id="dy" disabled={deleting} onClick={handleDelete}>
                Yes, delete my account
              </button>{' '}
              <button className="btn" id="dn" onClick={() => setConfirmDelete(false)}>Cancel</button>
              <div id="de" className="err" role="alert">{delErr}</div>
            </div>
          ) : me.closed ? (
            <div className="panel empty"><p>The feedback window is closed.</p></div>
          ) : !list.length ? (
            <div className="panel empty"><p>No courses are set up for your semester yet. Please contact the department office.</p></div>
          ) : !activeCourse ? (
            flash || done ? (
              <div className="panel empty">
                {flash && <p className="ok"><b>{flash}</b></p>}
                <p>{done === totalRequired ? 'You have submitted feedback for every course. Thank you.' : 'Select the next course from the list.'}</p>
              </div>
            ) : (
              <div className="panel">
                <h2>How it works</h2>
                <ol className="steps">
                  <li>Pick a course from the list.</li>
                  <li>Rate {N} statements from 1 to 5. It takes about 5 minutes.</li>
                  <li>Submit. Your answers are anonymous and cannot be traced back to you.</li>
                </ol>
                <p className="note">Repeat for each course. You can sign out and come back later.</p>
              </div>
            )
          ) : isDone(activeCourse) ? (
            <div className="panel empty"><p>You have already submitted feedback for {activeCourse.title}.</p></div>
          ) : (
            <div className="panel">
              <div className="ch">
                <span className="cm">
                  {activeCourse.code} &middot; {activeCourse.type} &middot; {activeCourse.credits} credit{activeCourse.credits > 1 ? 's' : ''}
                </span>
                <div className="ctitle">{activeCourse.title}</div>
                <span className="cm" style={{ fontSize: 13 }}>Instructor: <b>{activeCourse.instructor}</b></span>
              </div>
              <div className="notice">
                Responses are anonymous. Admins see only course averages, and only after the feedback window closes.
              </div>
              <div className="stk">
                <div className="legend">
                  <span><b>1</b> Strongly disagree</span>
                  <span><b>2</b> Disagree</span>
                  <span><b>3</b> Neutral</span>
                  <span><b>4</b> Agree</span>
                  <span><b>5</b> Strongly agree</span>
                </div>
                <div className="ptxt" id="pt">{answeredCount} of {N} answered</div>
                <div className="bar"><i id="pb" style={{ width: `${(answeredCount / N) * 100}%` }} /></div>
              </div>

              {groups.map(([k, title]) => (
                <fieldset key={k}>
                  <legend>{title}</legend>
                  {qs.q.map((q, i) => {
                    if (String(q[0]) !== k) return null;
                    const isMiss = missing.includes(i);
                    return (
                      <div className={`qr${isMiss ? ' miss' : ''}`} id={`r${i}`} key={i}>
                        <div>{i}. {q[1]}</div>
                        <div className="sc">
                          {[1, 2, 3, 4, 5].map(v => (
                            <label key={v}>
                              <input
                                type="radio"
                                name={`q${i}`}
                                value={v}
                                aria-label={String(v)}
                                checked={answers[i] === v}
                                onChange={() => setAnswer(i, v)}
                              />
                              <span>{v}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </fieldset>
              ))}

              <label className="f" style={{ marginTop: 8 }}>
                Comments (optional)
                <textarea
                  id="cm"
                  rows={3}
                  maxLength={1000}
                  value={comment}
                  onChange={e => setComment(e.target.value)}
                />
                <div className="counter" id="cc">{comment.length} / 1000</div>
              </label>
              <p className="note" style={{ marginTop: -8 }}>
                Comments are not included in any admin report. Please do not write your name or PRN.
              </p>
              <button className="btn pri" id="sub" disabled={submitting} onClick={() => handleSubmit(activeCourse)}>
                {submitting ? 'Submitting\u2026' : 'Submit feedback'}
              </button>
              <div id="m" className="err">{submitErr}</div>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
