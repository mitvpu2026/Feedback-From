import React, { useState, useRef } from 'react';
import { api } from '../api';

export default function StudentView({ qs, me, setMe, note, setNote }) {
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [devOtp, setDevOtp] = useState('');

  const [prn, setPrn] = useState('');
  const [name, setName] = useState('');
  const [sem, setSem] = useState('');
  const [err, setErr] = useState('');
  const [invalidField, setInvalidField] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const [selectedCode, setSelectedCode] = useState('');
  const [flash, setFlash] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [delErr, setDelErr] = useState('');

  const [answers, setAnswers] = useState({});
  const [missing, setMissing] = useState([]);
  const [comment, setComment] = useState('');
  const [submitErr, setSubmitErr] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const emailRef = useRef(null);
  const otpRef = useRef(null);
  const prnRef = useRef(null);
  const nameRef = useRef(null);
  const semRef = useRef(null);
  const formRef = useRef(null);

  function validateIdentity() {
    const em = email.trim().toLowerCase();
    const p = prn.trim();
    const n = name.trim();
    setInvalidField('');
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(em)) {
      setInvalidField('email');
      setErr('Enter a valid email address.');
      emailRef.current?.focus();
      return null;
    }
    if (!/^[a-z0-9._@-]{3,40}$/i.test(p)) {
      setInvalidField('prn');
      setErr('Enter your PRN (letters and numbers only).');
      prnRef.current?.focus();
      return null;
    }
    if (n.length < 2) {
      setInvalidField('name');
      setErr('Enter your full name.');
      nameRef.current?.focus();
      return null;
    }
    if (!sem) {
      setInvalidField('sem');
      setErr('Select your semester.');
      semRef.current?.focus();
      return null;
    }
    return { em, p, n };
  }

  async function handleLogin(e) {
    e.preventDefault();
    if (!otpSent) {
      const v = validateIdentity();
      if (!v) return;
      setSigningIn(true);
      setErr('');
      try {
        const res = await api('/api/login/request-otp', { email: v.em, prn: v.p, name: v.n, sem });
        setOtpSent(true);
        setDevOtp(res.devOtp || '');
        setOtp('');
        setTimeout(() => otpRef.current?.focus(), 0);
      } catch (ex) {
        setErr(ex.message);
      } finally {
        setSigningIn(false);
      }
      return;
    }

    const code = otp.trim();
    if (!/^\d{6}$/.test(code)) {
      setInvalidField('otp');
      setErr('Enter the 6-digit OTP sent to your email.');
      otpRef.current?.focus();
      return;
    }
    setSigningIn(true);
    setErr('');
    try {
      const data = await api('/api/login/verify-otp', { email: email.trim().toLowerCase(), otp: code });
      setMe(data);
      setNote('');
      setSelectedCode('');
      setFlash('');
      setOtpSent(false);
      setDevOtp('');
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

        {otpSent ? (
          <>
            <div className="notice">
              A 6-digit OTP was sent to <b>{email.trim().toLowerCase()}</b>.
              {devOtp && <><br />Dev OTP: <b>{devOtp}</b></>}
            </div>
            <label className="f">
              6-digit OTP
              <input
                ref={otpRef}
                id="otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otp}
                onChange={e => setOtp(e.target.value)}
                aria-invalid={invalidField === 'otp' || undefined}
              />
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn pri" id="go1" type="submit" disabled={signingIn}>
                {signingIn ? 'Verifying\u2026' : 'Verify & Sign in'}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => { setOtpSent(false); setOtp(''); setDevOtp(''); setErr(''); }}
              >
                Change email
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="f">
              Email ID
              <input
                ref={emailRef}
                id="email"
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                aria-invalid={invalidField === 'email' || undefined}
                autoComplete="email"
                maxLength={120}
              />
            </label>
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
              Name
              <input
                ref={nameRef}
                id="name"
                value={name}
                onChange={e => setName(e.target.value)}
                aria-invalid={invalidField === 'name' || undefined}
                autoComplete="name"
                maxLength={80}
              />
            </label>
            <label className="f">
              Semester
              <select
                ref={semRef}
                id="sem"
                value={sem}
                onChange={e => setSem(e.target.value)}
                aria-invalid={invalidField === 'sem' || undefined}
              >
                <option value="">Select semester</option>
                <option value="I">Semester I</option>
                <option value="III">Semester III</option>
                <option value="V">Semester V</option>
                <option value="VII">Semester VII</option>
              </select>
            </label>
            <div className="notice">
              Your email, PRN, and name are used only to verify your identity, identify your semester, and stop duplicate submissions. They are never stored with your ratings.
            </div>
            <button className="btn pri" id="go1" type="submit" disabled={signingIn}>
              {signingIn ? 'Sending OTP\u2026' : 'Send OTP'}
            </button>
          </>
        )}
        <div id="e1" className="err" role="alert">{err}</div>
        <p className="note" style={{ marginTop: 14 }}>
          By signing in you accept the <a href="terms.html">Terms</a> and <a href="privacy.html">Privacy Policy</a>.
        </p>
      </form>
    );
  }

  const isDone = c => me.done.includes(c.code);
  const list = me.courses || [];
  const done = list.filter(isDone).length;
  const activeCourse = list.find(c => c.code === selectedCode);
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
          <h2>Your courses <span>{done} of {list.length} submitted</span></h2>
          <div className="bt side" role="img" aria-label={`${done} of ${list.length} submitted`}>
            <i style={{ width: `${list.length ? (done / list.length) * 100 : 0}%` }} />
          </div>
          <ul className="cl">
            {list.map(c => (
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
                This removes your PRN, access code and the record of which courses you submitted. Ratings you already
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
                <p>{done === list.length ? 'You have submitted feedback for every course. Thank you.' : 'Select the next course from the list.'}</p>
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
                Responses are anonymous. Admins see only course averages, only after the feedback window closes, and only when 5 or more students have responded.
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
