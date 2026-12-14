import React, { useState, useEffect } from 'react';
import { api } from './api';
import StudentView from './components/StudentView.jsx';
import AdminView from './components/AdminView.jsx';

export default function App() {
  const [activeTab, setActiveTab] = useState('student');
  const [qs, setQs] = useState(null);
  const [qsErr, setQsErr] = useState(false);
  const [me, setMe] = useState(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await fetch('questions.json');
        const qData = await res.json();
        if (!mounted) return;
        setQs(qData);
        try {
          const meData = await api('/api/me');
          if (mounted) setMe(meData);
        } catch {
          /* not signed in */
        }
      } catch {
        if (mounted) setQsErr(true);
      }
    })();
    return () => { mounted = false; };
  }, []);

  return (
    <>
      <header className="top">
        <div className="wrap">
          <img src="logo.png" alt="MIT Vishwaprayaag University" />
          <nav>
            <button id="tS" className={activeTab === 'student' ? 'on' : ''} onClick={() => setActiveTab('student')}>
              Student
            </button>
            <button id="tA" className={activeTab === 'admin' ? 'on' : ''} onClick={() => setActiveTab('admin')}>
              Admin
            </button>
          </nav>
        </div>
      </header>

      <div className="band">
        <div className="wrap">
          <div className="eyebrow">School of Computing &middot; B.Tech (CSE) &middot; AY 2026&ndash;27</div>
          <h1>Course Feedback</h1>
          <p>Rate your courses and instructors for this semester. It takes about five minutes per course.</p>
        </div>
      </div>

      <main>
        <div id="student" hidden={activeTab !== 'student'}>
          {qsErr ? (
            <div className="panel err">Could not load the form. Check your connection and refresh the page.</div>
          ) : !qs ? (
            <div className="panel loading">Loading&hellip;</div>
          ) : (
            <StudentView qs={qs} me={me} setMe={setMe} note={note} setNote={setNote} />
          )}
        </div>

        <div id="admin" hidden={activeTab !== 'admin'}>
          {activeTab === 'admin' && <AdminView />}
        </div>
      </main>

      <footer>
        MIT Vishwaprayaag University, Solapur &middot; <a href="privacy.html">Privacy</a> &middot; <a href="terms.html">Terms</a>
        <div className="credits">Credits: Harshit Ranbhare B.Tech(IT) &middot; Ajinkya Supate B.Tech(IT) &middot; Amol Lange B.Tech(IT)</div>
      </footer>
    </>
  );
}
