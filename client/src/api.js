export const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export const apiUrl = path => `${API_BASE}${path}`;

const memTokens = { student: '', admin: '' };
const KEYS = { student: 'fb_sid', admin: 'fb_asid' };
const kindFor = path => (path.startsWith('/api/admin') ? 'admin' : 'student');

function getToken(kind) {
  try { return localStorage.getItem(KEYS[kind]) || memTokens[kind]; } catch { return memTokens[kind]; }
}

function setToken(kind, tok) {
  memTokens[kind] = tok || '';
  try {
    if (tok) localStorage.setItem(KEYS[kind], tok);
    else localStorage.removeItem(KEYS[kind]);
  } catch { /* ignore storage restrictions */ }
}

export async function api(path, body) {
  const kind = kindFor(path);
  const tok = getToken(kind);
  const headers = { 'Content-Type': 'application/json' };
  if (tok) headers.Authorization = `Bearer ${tok}`;
  const opts = { credentials: 'include', headers };
  if (body !== undefined) {
    opts.method = 'POST';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(apiUrl(path), opts);
  } catch {
    const err = new Error('Cannot reach the server. Check your internet connection and try again.');
    err.status = 0;
    throw err;
  }
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* ignore non-JSON body */
  }
  if (!res.ok) {
    if (res.status === 401) setToken(kind, '');
    const err = new Error(data.error || 'Something went wrong.');
    err.status = res.status;
    throw err;
  }
  if (path === '/api/login' && data.token) setToken('student', data.token);
  if (path === '/api/admin/login' && data.token) setToken('admin', data.token);
  if (path === '/api/logout' || path === '/api/account/delete') setToken('student', '');
  if (path === '/api/admin/logout') setToken('admin', '');
  return data;
}

export async function downloadFile(path, filename) {
  const tok = getToken(kindFor(path));
  const headers = tok ? { Authorization: `Bearer ${tok}` } : {};
  const res = await fetch(apiUrl(path), { credentials: 'include', headers });
  if (!res.ok) throw new Error('Download failed.');
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
