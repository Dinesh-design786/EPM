import test from 'node:test';
import assert from 'node:assert/strict';
import { jobFingerprint, listing } from '../server/jobs.mjs';
import { matchJobs } from '../public/scripts/matching.mjs';

test('drafts can be incomplete but published jobs require company details', () => {
  const draft = listing({ title: ' Engineer ', status: 'Draft' });
  assert.equal(draft.title, 'Engineer');
  assert.throws(() => listing({ ...draft, status: 'Published' }), /company/);
});

test('external listings require HTTPS and internal listings discard external links', () => {
  const job = {
    title: 'Engineer',
    company: 'Acme India',
    city: 'Delhi',
    experience: '1 year',
    description: 'Build apps',
    category: 'IT',
    mode: 'Remote',
    employment: 'Full-time',
    status: 'Published',
    destination: 'External',
    url: 'http://careers.acme.in',
  };
  assert.throws(() => listing(job), /HTTPS/);
  assert.equal(listing({ ...job, destination: 'EPM' }).url, '');
});

test('non-India jobs are rejected and automated imports force Pending Review', () => {
  assert.throws(() => listing({ title: 'Engineer', country: 'US', status: 'Draft' }), /India/);
  const imported = listing(
    { title: 'Backend Engineer', company: 'Acme', city: 'Pune', status: 'Published' },
    null,
    { forceStatus: 'Pending Review' },
  );
  assert.equal(imported.status, 'Pending Review');
});

test('jobFingerprint is deterministic across casing and whitespace', () => {
  const a = jobFingerprint({ company: 'Acme India', title: 'Frontend  Engineer', city: 'Bengaluru', url: 'https://acme.in/jobs/1#top' });
  const b = jobFingerprint({ company: 'acme india', title: 'frontend engineer', city: 'bengaluru', url: 'https://acme.in/jobs/1' });
  assert.equal(a, b);
});

test('matching counts aliases once, respects word boundaries and ranks unscored listings last', () => {
  const results = matchJobs('React.js and PostgreSQL', [
    { title: 'Unspecified', skills: '' },
    { title: 'Developer', skills: 'React, ReactJS, SQL' },
    { title: 'Database engineer', skills: 'Postgres' },
  ]);
  assert.deepEqual(
    results.map((result) => result.score),
    [100, 50, null],
  );
  assert.deepEqual(results[1].missing, ['SQL']);
});
