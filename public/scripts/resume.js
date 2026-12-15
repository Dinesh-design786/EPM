import { $, element, publishedJobs } from './shared.js';
import { matchJobs } from './matching.mjs';

import { extract, limit } from './extract.mjs';
const notice = (message) => ($('#notice').textContent = message);
let revision = 0;
function clearResults() {
  revision++;
  $('#results').replaceChildren();
  $('#summary').textContent = 'Add your résumé to rank the published roles by skill coverage.';
}
$('#file').onchange = async () => {
  const file = $('#file').files[0];
  if (!file) return;
  clearResults();
  const current = revision;
  $('#text').value = '';
  $('#check').disabled = true;
  $('#text').readOnly = true;
  notice('Reading your résumé…');
  try {
    const text = (await extract(file)).trim();
    if (!text) throw Error('No readable text found. For a scanned résumé, paste the text below.');
    if (text.length > limit) throw Error('Use a résumé under 200,000 characters.');
    if (current === revision) {
      $('#text').value = text;
      notice('Text extracted. Review it before checking your matches.');
    }
  } catch (error) {
    if (current === revision) notice(error.message + ' You can also paste your résumé text.');
  } finally {
    if (current === revision) {
      $('#check').disabled = false;
      $('#text').readOnly = false;
    }
  }
};
$('#text').oninput = () => {
  clearResults();
  notice('');
};

$('#checker').onsubmit = async (event) => {
  event.preventDefault();
  const text = $('#text').value.trim();
  if (!text) {
    notice('Enter résumé text to check your matches.');
    return;
  }
  const current = ++revision;
  notice('Checking published roles…');
  try {
    const ranked = matchJobs(text, await publishedJobs());
    if (current !== revision) return;
    const results = $('#results');
    results.replaceChildren();
    for (const { job, score, matched, missing } of ranked) {
      const item = element('article', '', 'result'),
        bar = element('div', '', 'bar');
      bar.append(
        element('h3', job.title),
        element('strong', score === null ? '—' : score + '%', 'score'),
      );
      item.append(bar, element('p', job.company + ' · ' + job.city, 'muted'));
      if (score !== null) {
        const track = element('div', '', 'scorebar'),
          fill = element('span', '');
        fill.style.width = score + '%';
        track.append(fill);
        item.append(
          track,
          element('p', 'Matched · ' + (matched.join(', ') || 'None found')),
          element('p', 'Missing · ' + (missing.join(', ') || 'None')),
        );
      } else item.append(element('p', 'Score unavailable. This role has no listed skills.'));
      const link = element('a', 'View job');
      link.href = '/jobs?role=' + encodeURIComponent(job.id);
      item.append(link);
      results.append(item);
    }
    $('#summary').textContent = ranked.length
      ? 'Ranked by the percentage of listed skills found in your text. Each skill counts once.'
      : 'No published jobs are available yet.';
    notice('Checked ' + ranked.length + ' published roles.');
  } catch (error) {
    if (current === revision) notice(error.message);
  }
};
