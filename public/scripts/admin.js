import { $, apiJson, element } from './shared.js';

const editor = $('#editor');
const fields = editor.elements;
let listings = [];
let editing = null;

function note(text) {
  $('#notice').textContent = text;
}
function signedIn(value) {
  $('#login').hidden = value;
  for (const selector of ['#desk', '#metrics', '#new', '#logout']) $(selector).hidden = !value;
  if (!value) editor.hidden = true;
}

async function api(path, method = 'GET', data) {
  try {
    return await apiJson(path, {
      method,
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  } catch (err) {
    if (err.status === 401 && path !== '/api/login') signedIn(false);
    throw err;
  }
}

function showMetrics(m) {
  const wrap = $('#metrics');
  wrap.replaceChildren();
  const stats = [
    ['Candidates', m.candidates],
    ['Active plans', m.activeSubscriptions],
    ['Published', m.publishedJobs],
    ['Pending review', m.pendingReviewJobs],
    ['Applications', m.applications],
    ['Revenue', '₹' + Number(m.revenueInr || 0).toLocaleString('en-IN')],
  ];
  for (const [label, value] of stats) {
    const box = element('div', '', 'metric');
    box.append(element('strong', String(value)), element('small', label));
    wrap.append(box);
  }
}

async function transition(job, status) {
  try {
    await api(`/api/admin/jobs/${job.id}/status`, 'POST', { status });
    note(`${job.title} moved to ${status}.`);
    await load();
  } catch (err) {
    note(err.message);
  }
}

function showList() {
  const list = $('#list');
  list.replaceChildren();
  for (const job of listings) {
    const row = element('div', '', 'row');
    const text = element('div', '');
    text.append(
      element('strong', job.title),
      element('small', [job.company, job.city, job.state].filter(Boolean).join(' · ')),
    );
    const controls = element('div', '', 'actions');
    const tag = element('span', job.status, 'tag ' + job.status.toLowerCase().replace(/\s+/g, '-'));
    controls.append(tag);

    if (job.status === 'Pending Review') {
      const approve = element('button', 'Approve & publish', 'btn primary');
      approve.onclick = () => transition(job, 'Published');
      const rejectBtn = element('button', 'Reject', 'btn');
      rejectBtn.onclick = () => transition(job, 'Rejected');
      controls.append(approve, rejectBtn);
    }

    const edit = element('button', 'Edit', 'btn');
    edit.setAttribute('aria-label', 'Edit ' + job.title);
    edit.onclick = () => openEditor(job);
    controls.append(edit);

    if (job.status !== 'Archived') {
      const archive = element('button', 'Archive', 'btn');
      archive.onclick = () => transition(job, 'Archived');
      controls.append(archive);
    }

    row.append(text, controls);
    list.append(row);
  }
  if (!list.childElementCount) list.textContent = 'No listings with this status.';
}

function openEditor(job) {
  editing = job?.id ?? null;
  editor.reset();
  for (const field of editor.querySelectorAll('[name]')) {
    if (job) field.value = job[field.name] || '';
  }
  $('#urlField').hidden = fields.destination.value !== 'External';
  $('#editorTitle').textContent = job ? 'Edit job' : 'New job';
  $('#publish').textContent = job?.status === 'Published' ? 'Update published job' : 'Publish job';
  $('#draft').textContent = job?.status === 'Published' ? 'Unpublish to draft' : 'Save draft';
  editor.hidden = false;
  note('');
  fields.title.focus();
}

async function load() {
  const status = $('#status').value;
  const [jobsRes, overview] = await Promise.all([
    api('/api/admin/jobs' + (status ? '?status=' + encodeURIComponent(status) : '')),
    api('/api/admin/overview'),
  ]);
  listings = jobsRes.items || [];
  signedIn(true);
  showMetrics(overview);
  showList();
}

$('#login').onsubmit = async (event) => {
  event.preventDefault();
  try {
    const form = $('#login').elements;
    const payload = {
      email: form.email.value,
      password: form.password.value,
      mfaCode: form.mfaCode.value,
    };
    const res = await api('/api/login', 'POST', payload);
    if (res.mfaRequired) {
      $('#mfaField').hidden = false;
      form.mfaCode.focus();
      note(res.error);
      return;
    }
    $('#login').reset();
    $('#mfaField').hidden = true;
    await load();
    note('');
  } catch (err) {
    if (err.data?.mfaRequired) {
      $('#mfaField').hidden = false;
      $('#login').elements.mfaCode.focus();
    }
    note(err.message);
  }
};

fields.destination.onchange = () => {
  $('#urlField').hidden = fields.destination.value !== 'External';
};

editor.onsubmit = async (event) => {
  event.preventDefault();
  const status = event.submitter?.value || 'Published';
  const input = { ...Object.fromEntries(new FormData(editor)), status };
  const buttons = [...editor.querySelectorAll('button')];
  buttons.forEach((b) => (b.disabled = true));
  try {
    const job = await api(
      '/api/admin/jobs' + (editing ? '/' + editing : ''),
      editing ? 'PUT' : 'POST',
      input,
    );
    editing = job.id;
    await load();
    editor.hidden = true;
    note(
      job.title +
        (status === 'Published' ? ' is published on the candidate board.' : ' is saved as a draft.'),
    );
  } catch (err) {
    note(err.message);
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
};

$('#new').onclick = () => openEditor();
$('#cancel').onclick = () => {
  editor.hidden = true;
};
$('#status').onchange = () => load().catch((err) => note(err.message));
$('#logout').onclick = async () => {
  try {
    await api('/api/admin/logout', 'POST');
    signedIn(false);
    note('Signed out.');
  } catch (err) {
    note(err.message);
  }
};

load().catch((err) => {
  if (err.status !== 401 && err.status !== 403) note(err.message);
});
