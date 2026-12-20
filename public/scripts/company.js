import { $, apiJson, element } from './shared.js';

const note = (msg) => ($('#notice').textContent = msg);

async function load() {
  try {
    const apps = await apiJson('/api/company/applications');
    const list = $('#list');
    list.replaceChildren();
    if (!apps.length) {
      list.textContent = 'No applications received yet.';
      return;
    }
    for (const app of apps) {
      const row = element('div', '', 'row');
      const info = element('div');
      const candidate = app.epm_profiles?.full_name || app.epm_profiles?.email || 'Candidate';
      info.append(
        element('strong', `${candidate} — ${app.jobs?.title || 'Role'}`),
        element('small', [app.epm_profiles?.experience, app.epm_profiles?.skills].filter(Boolean).join(' · ')),
      );
      if (app.cover_note) info.append(element('p', app.cover_note, 'muted'));

      const controls = element('div', '', 'actions');
      controls.append(element('span', app.status, 'tag'));
      if (app.resume_filename) {
        const dl = element('button', 'Download résumé', 'btn');
        dl.onclick = async () => {
          try {
            const { url } = await apiJson(`/api/applications/${app.id}/resume`);
            window.open(url, '_blank', 'noopener,noreferrer');
          } catch (err) {
            note(err.message);
          }
        };
        controls.append(dl);
      }
      const select = element('select');
      for (const st of ['reviewing', 'shortlisted', 'rejected']) {
        const opt = new Option(st, st, app.status === st, app.status === st);
        select.add(opt);
      }
      const save = element('button', 'Update', 'btn primary');
      save.onclick = async () => {
        try {
          await apiJson(`/api/company/applications/${app.id}/status`, 'PATCH', { status: select.value });
          note('Updated status to ' + select.value + '.');
          await load();
        } catch (err) {
          note(err.message);
        }
      };
      controls.append(select, save);
      row.append(info, controls);
      list.append(row);
    }
  } catch (err) {
    if (err.status === 401) location.replace('/');
    note(err.message);
  }
}

load();
