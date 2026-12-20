export const $ = (selector) => document.querySelector(selector);

export function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

export async function apiJson(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && typeof options.body === 'string' && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(url, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = Error(data.error || 'Request failed.');
    err.status = response.status;
    err.data = data;
    throw err;
  }
  return data;
}

export async function publishedJobs(params = {}) {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      query.set(k, String(v));
    }
  }
  const response = await fetch('/api/jobs' + (query.toString() ? '?' + query : ''));
  if (response.status === 401) {
    location.replace('/');
    return { items: [], total: 0, page: 1, pageSize: 20 };
  }
  if (!response.ok) throw Error('Could not load published jobs. Refresh to try again.');
  return response.json();
}
