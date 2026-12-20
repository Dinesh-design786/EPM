import { sha256Hex } from './crypto.mjs';
import { reject } from './http.mjs';

export const JOB_STATUSES = [
  'Draft',
  'Pending Review',
  'Published',
  'Expired',
  'Rejected',
  'Archived',
];

const CHOICES = {
  category: ['IT', 'Non-IT'],
  mode: ['On-site', 'Remote', 'Hybrid'],
  employment: ['Full-time', 'Part-time', 'Contract', 'Internship'],
  destination: ['EPM', 'External'],
};

const MAX_LENGTHS = {
  company: 200,
  title: 200,
  city: 200,
  state: 120,
  mode: 40,
  category: 40,
  subcategory: 120,
  experience: 200,
  skills: 500,
  description: 8000,
  employment: 40,
  destination: 40,
  url: 2000,
  status: 40,
  color: 20,
};

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function normalizeUrl(raw) {
  const value = clean(raw);
  if (!value) return '';
  if (!URL.canParse(value)) return '';
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:') return '';
  parsed.hash = '';
  return parsed.toString();
}

export function jobFingerprint(job) {
  const norm = (s) =>
    String(s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const base = [
    norm(job.source_job_id || ''),
    norm(job.company),
    norm(job.title),
    norm(job.city),
    normalizeUrl(job.url || job.source_url || '').toLowerCase(),
  ].join('|');
  return sha256Hex(base);
}

export function listing(input, previous = null, { forceStatus = null } = {}) {
  const job = {
    color: previous?.color && /^#[0-9a-f]{6}$/i.test(previous.color) ? previous.color : '#e0eacf',
    country: 'IN',
  };

  for (const [key, max] of Object.entries(MAX_LENGTHS)) {
    if (key === 'color') {
      const provided = clean(input?.color);
      if (provided && /^#[0-9a-f]{6}$/i.test(provided)) job.color = provided;
      continue;
    }
    const val = clean(input?.[key]);
    if (val.length > max) reject(400, 'Field too long: ' + key);
    job[key] = val;
  }

  if (forceStatus) job.status = forceStatus;
  if (!job.status) job.status = previous?.status || 'Draft';
  if (!job.title || !JOB_STATUSES.includes(job.status)) {
    reject(400, 'Enter a job title and valid status.');
  }

  const country = clean(input?.country || 'IN').toUpperCase();
  if (country !== 'IN') {
    reject(400, 'Only India-based (IN) opportunities are supported.');
  }

  if (job.mode && !CHOICES.mode.includes(job.mode)) reject(400, 'Choose a valid work mode.');
  if (job.category && !CHOICES.category.includes(job.category)) reject(400, 'Choose a valid category.');
  if (job.employment && !CHOICES.employment.includes(job.employment)) {
    reject(400, 'Choose a valid employment type.');
  }
  if (!job.destination) job.destination = 'EPM';
  if (!CHOICES.destination.includes(job.destination)) reject(400, 'Choose a valid application destination.');

  if (job.status === 'Published') {
    for (const key of ['company', 'city', 'experience', 'description']) {
      if (!job[key]) reject(400, 'Enter ' + key + ' before publishing.');
    }
    for (const [key, values] of Object.entries(CHOICES)) {
      if (!values.includes(job[key])) reject(400, 'Choose a valid ' + key + '.');
    }
    if (job.destination === 'External') {
      if (!URL.canParse(job.url) || new URL(job.url).protocol !== 'https:') {
        reject(400, 'Enter a valid HTTPS employer application link.');
      }
    }
  }

  if (job.destination !== 'External') {
    job.url = '';
  } else if (job.url && (!URL.canParse(job.url) || new URL(job.url).protocol !== 'https:')) {
    reject(400, 'Employer application URL must use HTTPS.');
  }

  if (input?.company_id && typeof input.company_id === 'string') {
    if (!/^[0-9a-f-]{36}$/i.test(input.company_id.trim())) {
      reject(400, 'Invalid company_id.');
    }
    job.company_id = input.company_id.trim();
  } else if (previous?.company_id) {
    job.company_id = previous.company_id;
  }

  if (input?.expires_at) {
    const dt = new Date(input.expires_at);
    if (Number.isNaN(dt.getTime())) reject(400, 'Invalid expires_at timestamp.');
    job.expires_at = dt.toISOString();
  }

  if (input?.source_job_id) job.source_job_id = clean(input.source_job_id).slice(0, 200);
  if (input?.source_url) {
    const sUrl = normalizeUrl(input.source_url);
    if (!sUrl) reject(400, 'source_url must be a valid HTTPS URL.');
    job.source_url = sUrl;
  }

  return job;
}
