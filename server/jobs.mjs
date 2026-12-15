import { reject } from './http.mjs';
export function listing(input, previous) {
  const job = { color: previous?.color || '#e0eacf', sample: previous?.sample || false };
  for (const key of [
    'company',
    'title',
    'city',
    'mode',
    'category',
    'experience',
    'skills',
    'description',
    'employment',
    'destination',
    'url',
    'status',
  ]) {
    job[key] = typeof input?.[key] === 'string' ? input[key].trim() : '';
    if (job[key].length > (key === 'description' ? 8000 : key === 'url' ? 2000 : 200))
      reject(400, 'Field too long: ' + key);
  }
  if (!job.title || !['Draft', 'Published'].includes(job.status))
    reject(400, 'Enter a job title and valid status.');
  if (job.status === 'Published') {
    for (const key of ['company', 'city', 'experience', 'description'])
      if (!job[key]) reject(400, 'Enter ' + key + ' before publishing.');
    const choices = {
      category: ['IT', 'Non-IT'],
      mode: ['On-site', 'Remote', 'Hybrid'],
      employment: ['Full-time', 'Part-time', 'Contract', 'Internship'],
      destination: ['EPM', 'External'],
    };
    for (const [key, values] of Object.entries(choices))
      if (!values.includes(job[key])) reject(400, 'Choose a valid ' + key + '.');
    if (job.destination === 'External' && !(job.sample && !job.url)) {
      if (!URL.canParse(job.url) || new URL(job.url).protocol !== 'https:')
        reject(400, 'Enter an HTTPS employer application link.');
    }
  }
  if (job.destination !== 'External') job.url = '';
  return job;
}
