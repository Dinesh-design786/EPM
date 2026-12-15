export const $ = (selector) => document.querySelector(selector);

export function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

export async function publishedJobs() {
  const response = await fetch('/api/jobs');
  if (response.status === 401) location.replace('/');
  if (!response.ok) throw Error('Could not load published jobs. Refresh to try again.');
  return response.json();
}
