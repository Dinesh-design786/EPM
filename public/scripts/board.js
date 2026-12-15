import { $, element, publishedJobs } from './shared.js';

const saved = new Set();
const applied = new Set();
const panel = $('.details');
const filters = {
  category: $('select[aria-label="Category"]'),
  city: $('select[aria-label="Location"]'),
  mode: $('select[aria-label="Work mode"]'),
};
const headings = { Explore: 'Open roles', Saved: 'Saved jobs', Applications: 'My applications' };
const emptyMessages = {
  Explore: 'No matching roles. Try a different search or filter.',
  Saved: 'No saved roles match this view.',
  Applications: 'No applications match this view.',
};
let tab = 'Explore';
let query = '';
let jobs = [];
let requestedRole = Number(new URLSearchParams(location.search).get('role'));

function button(label, onClick, className) {
  const control = element('button', label, className);
  control.onclick = onClick;
  return control;
}

function showDetails(job) {
  const external = job.destination === 'External';
  const completed = applied.has(job.id);
  const action = external ? 'Preview referral intent' : 'Preview application';
  const status = external ? 'Intent recorded' : 'Application recorded';
  const apply = button(
    completed ? status : action,
    () => {
      applied.add(job.id);
      showDetails(job);
      render();
    },
    'primary',
  );
  apply.disabled = completed;
  panel.replaceChildren(
    element('div', job.company, 'eyebrow'),
    element('h3', job.title),
    element('p', job.description),
    element(
      'p',
      [job.city, job.mode, job.employment, job.experience, job.skills].filter(Boolean).join(' · '),
      'minor',
    ),
    element(
      'p',
      external
        ? 'Employer-site referral. One credit records your intent. Complete the application with the employer.'
        : 'Apply through EPM. One credit is used when your application is accepted.',
    ),
    apply,
    button('Close', () => {
      panel.hidden = true;
    }),
  );
  if (external && completed && /^https:\/\//i.test(job.url)) {
    const link = element('a', 'Continue to employer website');
    link.href = job.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    panel.append(link);
  }
  panel.hidden = false;
  panel.focus();
}

function jobCard(job) {
  const card = element('article');
  const top = element('div', '', 'cardtop');
  const company = element('div', '', 'company');
  const logo = element('span', job.company[0], 'logo');
  if (/^#[0-9a-f]{6}$/i.test(job.color)) logo.style.background = job.color;
  company.append(logo, job.company);
  const isSaved = saved.has(job.id);
  const save = button(
    isSaved ? '★' : '☆',
    () => {
      if (isSaved) saved.delete(job.id);
      else saved.add(job.id);
      panel.hidden = true;
      render();
    },
    'save',
  );
  save.setAttribute('aria-label', 'Save ' + job.title);
  save.setAttribute('aria-pressed', String(isSaved));
  top.append(company, save);
  const tags = element('div', '', 'tags');
  for (const value of [job.mode, job.employment, job.experience]) tags.append(element('span', value));
  const foot = element('div', '', 'foot');
  const status = job.destination === 'External' ? 'Intent recorded' : 'Submitted';
  foot.append(
    element('span', tab === 'Applications' ? status : job.category, 'minor'),
    button('View role', () => showDetails(job)),
  );
  card.append(top, element('h3', job.title), element('span', job.city + ', India', 'minor'), tags, foot);
  return card;
}

function matches(job) {
  if (tab === 'Saved' && !saved.has(job.id)) return false;
  if (tab === 'Applications' && !applied.has(job.id)) return false;
  for (const [key, filter] of Object.entries(filters)) {
    if (filter.selectedIndex > 0 && filter.value !== job[key]) return false;
  }
  return [job.company, job.title, job.city, job.mode, job.category, job.experience, job.skills]
    .join(' ')
    .toLowerCase()
    .includes(query);
}

function render() {
  const visible = jobs.filter(matches);
  $('h2').textContent = headings[tab];
  $('.grid').replaceChildren(...visible.map(jobCard));
  if (!visible.length) $('.grid').textContent = emptyMessages[tab];
  $('.count').textContent = visible.length + (visible.length === 1 ? ' role' : ' roles');
  for (const item of document.querySelectorAll('[data-tab]'))
    item.setAttribute('aria-current', String(item.dataset.tab === tab));
}

function updateResults() {
  panel.hidden = true;
  render();
}
for (const item of document.querySelectorAll('[data-tab]')) {
  item.onclick = () => {
    tab = item.dataset.tab;
    query = '';
    $('.search input').value = '';
    for (const filter of Object.values(filters)) filter.selectedIndex = 0;
    updateResults();
  };
}
$('.search').onsubmit = (event) => {
  event.preventDefault();
  query = $('.search input').value.trim().toLowerCase();
  updateResults();
};
for (const filter of Object.values(filters)) filter.onchange = updateResults;
$('#signout').onclick = async () => {
  const res = await fetch('/api/candidate/logout', { method: 'POST' });
  if (res.ok) location.replace('/');
};

let revision = 0;
async function refresh() {
  const current = ++revision;
  try {
    const records = await publishedJobs();
    if (current !== revision) return;
    jobs = records;
    const chosen = filters.city.value;
    filters.city.length = 1;
    const cities = new Set(jobs.map((job) => job.city));
    for (const city of cities) filters.city.add(new Option(city));
    if (cities.has(chosen)) filters.city.value = chosen;
    updateResults();
    const requested = jobs.find((job) => job.id === requestedRole);
    if (requested) {
      showDetails(requested);
      requestedRole = 0;
    }
  } catch {
    if (current !== revision) return;
    jobs = [];
    updateResults();
    $('.grid').textContent = 'Could not load published jobs. Refresh to try again.';
  }
}
window.addEventListener('pageshow', refresh);
window.addEventListener('focus', refresh);
