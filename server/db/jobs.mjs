import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { sampleJobs } from './sample-jobs.mjs';
import * as cloud from './supabase.mjs';
const data = new URL('../../data/', import.meta.url);
mkdirSync(data, { recursive: true });
export const db = new DatabaseSync(process.env.EPM_DATABASE || new URL('jobs.sqlite', data));
db.exec('CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY, record TEXT NOT NULL)');
const insert = db.prepare('INSERT INTO jobs(record) VALUES (?)');
if (!cloud.enabled && !db.prepare('SELECT id FROM jobs LIMIT 1').get()) {
  db.exec('BEGIN');
  for (const job of sampleJobs) insert.run(JSON.stringify(job));
  db.exec('COMMIT');
}
if (cloud.enabled) {
  if (
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='candidates'").get() &&
    db.prepare('SELECT 1 FROM candidates LIMIT 1').get()
  ) {
    console.warn(
      'Existing SQLite accounts remain local. Candidates must register or sign in with Google in Supabase.',
    );
  }
  await cloud.importListings(db);
  console.log('Using Supabase for jobs and candidate authentication.');
}

function listJobs(publishedOnly) {
  const rows = db.prepare('SELECT * FROM jobs ORDER BY id DESC').all();
  const jobs = rows.map((row) => ({ ...JSON.parse(row.record), id: row.id }));
  return publishedOnly ? jobs.filter((job) => job.status === 'Published') : jobs;
}
function getJob(id) {
  const row = db.prepare('SELECT record FROM jobs WHERE id=?').get(id);
  return row && JSON.parse(row.record);
}
function saveJob(job, id) {
  const record = JSON.stringify(job);
  if (!id) return Number(insert.run(record).lastInsertRowid);
  db.prepare('UPDATE jobs SET record=? WHERE id=?').run(record, id);
  return Number(id);
}
export const jobs = cloud.enabled ? cloud : { listJobs, getJob, saveJob };
