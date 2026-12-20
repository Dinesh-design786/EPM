import { $, apiJson, element, publishedJobs } from './shared.js';

const panel = $('.details');
const notice = (text) => ($('#boardNotice').textContent = text || '');
const source = $('select[aria-label="Job source"]');
const filters = {
  category: $('select[aria-label="Category"]'),
  city: $('select[aria-label="Location"]'),
  mode: $('select[aria-label="Work mode"]'),
  employment: $('select[aria-label="Employment"]'),
};
const headings = { Explore: 'Open roles', Saved: 'Saved jobs', Applications: 'My applications' };
const emptyMessages = {
  Explore: 'No matching roles. Try a different search or filter.',
  Saved: 'No saved roles yet.',
  Applications: 'No applications submitted yet.',
};

let tab = 'Explore';
let query = '';
let page = 1;
const pageSize = 12;
let total = 0;
let jobs = [];
let savedIds = new Set();
let applicationsByJob = new Map();
let paymentsEnabled = false;
let requestedRole = Number(new URLSearchParams(location.search).get('role'));

function button(label, onClick, className) {
  const control = element('button', label, className);
  control.type = 'button';
  control.onclick = onClick;
  return control;
}

async function loadAccount() {
  try {
    const [{ profile, entitlement }, config] = await Promise.all([
      apiJson('/api/candidate/me'),
      apiJson('/api/candidate/config'),
    ]);
    paymentsEnabled = config.paymentsEnabled === true;
    $('#adminLink').hidden = profile.role !== 'admin';
    $('#companyLink').hidden = !['company', 'admin'].includes(profile.role);

    if (entitlement.creditsRemaining > 0) {
      $('#creditBalance').textContent = `${entitlement.creditsRemaining} credits remaining`;
      const expiry = entitlement.nearestExpiry
        ? 'Valid until ' + new Date(entitlement.nearestExpiry).toLocaleDateString('en-IN')
        : '';
      $('#creditExpiry').textContent = expiry || 'Active weekly plan.';
    } else {
      $('#creditBalance').textContent = '0 active credits';
      $('#creditExpiry').textContent = 'Activate EPM Starter to apply for up to 15 roles.';
    }
    $('#buyPlan').disabled = !paymentsEnabled;
    $('#buyPlan').textContent = paymentsEnabled ? 'Activate ₹49 plan' : 'Payments unavailable';
  } catch (err) {
    if (err.status === 401) location.replace('/');
  }
}

async function startCheckout() {
  if (!window.Razorpay) {
    notice('Razorpay checkout script failed to load. Check your connection and refresh.');
    return;
  }
  $('#buyPlan').disabled = true;
  notice('Creating payment order…');
  try {
    const order = await apiJson('/api/payments/razorpay/order', {
      method: 'POST',
      body: JSON.stringify({ planId: 'epm-starter-7d' }),
    });
    const rzp = new window.Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      name: 'EPM Referral Community',
      description: `${order.plan.name} (${order.plan.credits} credits / ${order.plan.validityDays} days)`,
      order_id: order.orderId,
      handler: async (response) => {
        try {
          await apiJson('/api/payments/razorpay/verify', {
            method: 'POST',
            body: JSON.stringify(response),
          });
          notice('Payment verified! Your 15 application credits are now active.');
          await loadAccount();
        } catch (err) {
          notice(err.message);
        }
      },
      modal: {
        ondismiss: () => notice('Checkout closed. No payment was charged.'),
      },
    });
    rzp.open();
  } catch (err) {
    notice(err.message);
  } finally {
    $('#buyPlan').disabled = !paymentsEnabled;
  }
}

$('#buyPlan').onclick = startCheckout;

function showDetails(job) {
  if (job.employerFeed) {
    const link = element('a', 'Apply on employer website ↗', 'primary');
    link.href = job.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    panel.replaceChildren(element('h3', job.title), element('p', job.description), link,
      button('Close', () => { panel.hidden = true; }));
    panel.hidden = false;
    panel.focus();
    return;
  }
  const external = job.destination === 'External';
  const existingApp = applicationsByJob.get(job.id);
  const completed = Boolean(existingApp);

  panel.replaceChildren(
    element('div', job.company, 'eyebrow'),
    element('h3', job.title),
    element('p', job.description),
    element(
      'p',
      [job.city, job.state, job.mode, job.employment, job.experience, job.skills].filter(Boolean).join(' · '),
      'minor',
    ),
    element(
      'p',
      external
        ? 'Employer-site referral. One credit records your intent before redirecting you to the employer website.'
        : 'Apply directly through EPM. One credit is deducted when your application is accepted.',
    ),
  );

  if (completed) {
    panel.append(element('p', 'Status: ' + existingApp.status.replace('_', ' '), 'minor'));
    if (external && /^https:\/\//i.test(job.url)) {
      const link = element('a', 'Continue to employer website');
      link.href = job.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      panel.append(link);
    }
  } else if (external) {
    const apply = button(
      'Record intent & continue (1 credit)',
      async () => {
        apply.disabled = true;
        try {
          const result = await apiJson(`/api/jobs/${job.id}/apply`, {
            method: 'POST',
            body: JSON.stringify({}),
          });
          applicationsByJob.set(job.id, result.application);
          await loadAccount();
          showDetails(job);
          if (result.redirect_url && /^https:\/\//i.test(result.redirect_url)) {
            window.open(result.redirect_url, '_blank', 'noopener,noreferrer');
          }
          notice(result.duplicate ? 'Intent already recorded (no extra credit used).' : 'Intent recorded.');
        } catch (err) {
          notice(err.message);
          apply.disabled = false;
        }
      },
      'primary',
    );
    panel.append(apply);
  } else {
    const form = element('form', '', 'applyForm');
    const noteLabel = element('label', 'Cover note (optional)');
    const noteInput = element('textarea');
    noteInput.rows = 3;
    noteInput.maxLength = 4000;
    noteLabel.append(noteInput);

    const fileLabel = element('label', 'Attach résumé (PDF, DOCX, or TXT · max 5 MB)');
    const fileInput = element('input');
    fileInput.type = 'file';
    fileInput.accept = '.pdf,.docx,.txt';
    fileLabel.append(fileInput);

    const submit = element('button', 'Submit application (1 credit)', 'primary');
    submit.type = 'submit';
    form.append(noteLabel, fileLabel, submit);

    form.onsubmit = async (event) => {
      event.preventDefault();
      submit.disabled = true;
      try {
        let resumePath = null;
        let resumeFilename = null;
        const file = fileInput.files[0];
        if (file) {
          const uploaded = await apiJson('/api/resumes/upload', {
            method: 'POST',
            headers: {
              'Content-Type': file.type || 'application/octet-stream',
              'X-Resume-Filename': file.name,
            },
            body: await file.arrayBuffer(),
          });
          resumePath = uploaded.path;
          resumeFilename = uploaded.filename;
        }
        const result = await apiJson(`/api/jobs/${job.id}/apply`, {
          method: 'POST',
          body: JSON.stringify({
            coverNote: noteInput.value.trim(),
            resumePath,
            resumeFilename,
          }),
        });
        applicationsByJob.set(job.id, result.application);
        await loadAccount();
        showDetails(job);
        notice(result.duplicate ? 'Already applied (no extra credit used).' : 'Application submitted.');
      } catch (err) {
        notice(err.message);
        submit.disabled = false;
      }
    };
    panel.append(form);
  }

  panel.append(
    button('Close', () => {
      panel.hidden = true;
    }),
  );
  panel.hidden = false;
  panel.focus();
}

function jobCard(job) {
  const card = element('article');
  const top = element('div', '', 'cardtop');
  const company = element('div', '', 'company');
  const logo = element('span', (job.company || '?')[0], 'logo');
  if (/^#[0-9a-f]{6}$/i.test(job.color)) logo.style.background = job.color;
  company.append(logo, job.company);

  const isSaved = savedIds.has(job.id);
  const save = button(
    isSaved ? '★' : '☆',
    async () => {
      save.disabled = true;
      try {
        if (isSaved) {
          await apiJson(`/api/saved-jobs/${job.id}`, { method: 'DELETE' });
          savedIds.delete(job.id);
        } else {
          await apiJson(`/api/saved-jobs/${job.id}`, { method: 'PUT' });
          savedIds.add(job.id);
        }
        render();
      } catch (err) {
        notice(err.message);
      } finally {
        save.disabled = false;
      }
    },
    'save',
  );
  save.setAttribute('aria-label', 'Save ' + job.title);
  save.setAttribute('aria-pressed', String(isSaved));
  top.append(company);
  if (!job.employerFeed) top.append(save);

  const tags = element('div', '', 'tags');
  for (const value of [job.mode, job.employment, job.experience].filter(Boolean)) {
    tags.append(element('span', value));
  }
  const foot = element('div', '', 'foot');
  const app = applicationsByJob.get(job.id);
  const meta = app ? app.status.replace('_', ' ') : job.category;
  foot.append(element('span', meta, 'minor'), button('View role', () => showDetails(job)));
  card.append(top, element('h3', job.title), element('span', job.city + ', India', 'minor'), tags, foot);
  return card;
}

function render() {
  $('h2').textContent = headings[tab];
  $('.grid').replaceChildren(...jobs.map(jobCard));
  if (!jobs.length) $('.grid').textContent = emptyMessages[tab];
  const shownCount = tab === 'Explore' ? total : jobs.length;
  $('.count').textContent = shownCount + (shownCount === 1 ? ' role' : ' roles');
  for (const item of document.querySelectorAll('[data-tab]')) {
    item.setAttribute('aria-current', String(item.dataset.tab === tab));
  }
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  $('#pager').hidden = tab !== 'Explore' || totalPages <= 1;
  $('#pageInfo').textContent = `Page ${page} of ${totalPages}`;
  $('#prevPage').disabled = page <= 1;
  $('#nextPage').disabled = page >= totalPages;
}

let revision = 0;
async function refresh() {
  const current = ++revision;
  try {
    const [savedRows, appRows] = await Promise.all([
      apiJson('/api/saved-jobs'),
      apiJson('/api/applications'),
    ]);
    if (current !== revision) return;
    savedIds = new Set(savedRows.map((j) => j.id));
    applicationsByJob = new Map(appRows.map((a) => [a.job_id, a]));

    if (tab === 'Saved') {
      jobs = savedRows;
      total = savedRows.length;
    } else if (tab === 'Applications') {
      jobs = appRows.filter((a) => a.jobs).map((a) => ({ ...a.jobs, id: a.job_id }));
      total = jobs.length;
    } else {
      const result = await publishedJobs({
        source: source.value,
        q: query,
        category: filters.category.value,
        city: filters.city.value,
        mode: filters.mode.value,
        employment: filters.employment.value,
        page,
        pageSize,
        facets: 1,
      });
      if (current !== revision) return;
      jobs = result.items || [];
      total = result.total || 0;

      if (result.facets?.cities) {
        const chosen = filters.city.value;
        filters.city.length = 1;
        for (const city of result.facets.cities) filters.city.add(new Option(city, city));
        if (result.facets.cities.includes(chosen)) filters.city.value = chosen;
      }
    }

    render();

    if (requestedRole) {
      const requested = jobs.find((j) => j.id === requestedRole) || (await apiJson(`/api/jobs/${requestedRole}`).catch(() => null));
      if (requested) showDetails(requested);
      requestedRole = 0;
    }
  } catch (err) {
    if (current !== revision) return;
    if (err.status === 401) location.replace('/');
    jobs = [];
    total = 0;
    render();
    $('.grid').textContent = 'Could not load published jobs. Refresh to try again.';
  }
}

for (const item of document.querySelectorAll('[data-tab]')) {
  item.onclick = () => {
    tab = item.dataset.tab;
    page = 1;
    panel.hidden = true;
    refresh();
  };
}

$('.search').onsubmit = (event) => {
  event.preventDefault();
  query = $('.search input').value.trim();
  page = 1;
  panel.hidden = true;
  refresh();
};

source.onchange = () => {
  for (const filter of Object.values(filters)) filter.selectedIndex = 0;
  panel.hidden = true;
  page = 1;
  refresh();
};
for (const filter of Object.values(filters)) {
  filter.onchange = () => {
    page = 1;
    panel.hidden = true;
    refresh();
  };
}

$('#prevPage').onclick = () => {
  if (page > 1) {
    page--;
    refresh();
  }
};
$('#nextPage').onclick = () => {
  page++;
  refresh();
};

$('#signout').onclick = async () => {
  await fetch('/api/candidate/logout', { method: 'POST' });
  location.replace('/');
};

loadAccount();
refresh();
window.addEventListener('pageshow', refresh);
