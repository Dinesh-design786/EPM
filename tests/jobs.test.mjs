import test from 'node:test';
import assert from 'node:assert/strict';
import { listing } from '../server/jobs.mjs';
import { matchJobs } from '../public/scripts/matching.mjs';

test('drafts can be incomplete but published jobs require company details', () => {
  const draft = listing({ title: ' Engineer ', status: 'Draft' });
  assert.equal(draft.title, 'Engineer');
  assert.throws(() => listing({ ...draft, status: 'Published' }), /company/);
});

test('external listings require HTTPS and internal listings discard external links', () => {
  const job = {
    title: 'Engineer', company: 'Example', city: 'Delhi', experience: '1 year',
    description: 'Build apps', category: 'IT', mode: 'Remote', employment: 'Full-time',
    status: 'Published', destination: 'External', url: 'http://example.org',
  };
  assert.throws(() => listing(job), /HTTPS/);
  assert.equal(listing({ ...job, destination: 'EPM' }).url, '');
});

test('matching counts aliases once, respects word boundaries and ranks unscored listings last', () => {
  const results = matchJobs('React.js and PostgreSQL', [
    { title: 'Unspecified', skills: '' },
    { title: 'Developer', skills: 'React, ReactJS, SQL' },
    { title: 'Database engineer', skills: 'Postgres' },
  ]);
  assert.deepEqual(results.map((result) => result.score), [100, 50, null]);
  assert.deepEqual(results[1].missing, ['SQL']);
});
