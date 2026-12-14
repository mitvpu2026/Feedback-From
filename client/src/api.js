export const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export const apiUrl = path => `${API_BASE}${path}`;

export async function api(path, body) {
  const opts = { credentials: 'include', headers: { 'Content-Type': 'application/json' } };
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
    const err = new Error(data.error || 'Something went wrong.');
    err.status = res.status;
    throw err;
  }
  return data;
}
