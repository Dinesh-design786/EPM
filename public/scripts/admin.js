import { $, element } from './shared.js';

const editor = $('#editor');
const fields = editor.elements;
let listings = [];
let editing = null;

function note(text) {
  $('#notice').textContent = text;
}
function signedIn(value) {
  $('#login').hidden = value;
  for (const selector of ['#desk', '#new', '#logout']) $(selector).hidden = !value;
  if (!value) editor.hidden = true;
}
async function api(path, method = 'GET', data) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await res.json();
  if (!res.ok) {
    if (res.status === 401) signedIn(false);
    throw Error(result.error);
  }
  return result;
}

function showList() {
  const list = $('#list');
  list.replaceChildren();
  const status = $('#status').value;
  for (const job of listings.filter((j) => status === 'All statuses' || j.status === status)) {
    const row = element('div', '', 'row');
    const text = element('div', '');
    text.append(
      element('strong', job.title),
      element('small', [job.company, job.city].filter(Boolean).join(' · ')),
    );
    const controls = element('div', '', 'actions');
    const edit = element('button', 'Edit', 'btn');
    edit.setAttribute('aria-label', 'Edit ' + job.title);
    edit.onclick = () => openEditor(job);
    controls.append(element('span', job.status, 'tag ' + job.status.toLowerCase()), edit);
    row.append(text, controls);
    list.append(row);
  }
  if (!list.childElementCount) list.textContent = 'No listings with this status.';
}
function openEditor(job) {
  editing = job?.id ?? null;
  editor.reset();
  for (const field of editor.querySelectorAll('[name]')) if (job) field.value = job[field.name] || '';
  $('#urlField').hidden = fields.destination.value !== 'External';
  $('#editorTitle').textContent = job ? 'Edit job' : 'New job';
  $('#publish').textContent = job?.status === 'Published' ? 'Update published job' : 'Publish job';
  $('#draft').textContent = job?.status === 'Published' ? 'Unpublish to draft' : 'Save draft';
  editor.hidden = false;
  note('');
  fields.title.focus();
}
async function load() {
  listings = await api('/api/admin/jobs');
  signedIn(true);
  showList();
}
$('#login').onsubmit = async (event) => {
  event.preventDefault();
  try {
    await api('/api/login', 'POST', { password: $('#login').elements.password.value });
    $('#login').reset();
    await load();
    note('');
  } catch (err) {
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
$('#status').onchange = showList;
$('#logout').onclick = async () => {
  try {
    await api('/api/admin/logout', 'POST');
    signedIn(false);
    note('Signed out.');
  } catch (err) {
    note(err.message);
  }
};
if (location.protocol === 'file:') {
  $('#login').hidden = true;
  note('Open Start EPM.cmd in the project folder, then visit the admin address shown in the terminal.');
} else
  load().catch((err) => {
    if (err.message !== 'Sign in to manage listings.') note(err.message);
  });
