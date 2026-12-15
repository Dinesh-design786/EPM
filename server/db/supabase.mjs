import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key, SUPABASE_SECRET_KEY: secret } = process.env;
const serverKey = process.env.EPM_JOBS_KEY;
export const enabled = Boolean(url || key || secret || serverKey);
if (
  enabled &&
  (!url || !key || !(secret || serverKey) || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url))
) {
  throw Error('Set the Supabase URL, publishable key and jobs access key together in .env.');
}
const options = { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false };
const admin =
  enabled &&
  createClient(url, secret || key, {
    auth: options,
    global: { headers: serverKey ? { 'x-epm-server': serverKey } : {} },
  });

export async function googleEnabled() {
  const response = await fetch(new URL('/auth/v1/settings', url), {
    headers: { apikey: key },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return false;
  return (await response.json()).external?.google === true;
}

// Each OAuth attempt owns its own in-memory PKCE verifier.
export function authClient() {
  return createClient(url, key, { auth: { ...options, flowType: 'pkce' } }).auth;
}

function unwrap({ data, error }) {
  if (error) {
    console.error('Supabase jobs request failed', error.code);
    throw Object.assign(
      Error('Could not access the Supabase jobs table. Check the project settings and migration.'),
      { status: 503 },
    );
  }
  return data;
}

export async function importListings(db) {
  const rows = db.prepare('SELECT id, record FROM jobs ORDER BY id').all();
  if (!rows.length) return;
  const payload = rows.map((row) => ({ local_id: row.id, record: JSON.parse(row.record) }));
  unwrap(
    await admin.from('epm_jobs').upsert(payload, { onConflict: 'local_id', ignoreDuplicates: true }),
  );
}

export async function listJobs(publishedOnly) {
  const jobs = [];
  while (true) {
    let query = admin.from('epm_jobs').select('id,record').order('id', { ascending: false }).limit(500);
    if (publishedOnly) query = query.eq('record->>status', 'Published');
    if (jobs.length) query = query.lt('id', jobs.at(-1).id);
    const rows = unwrap(await query);
    if (!rows.length) return jobs;
    jobs.push(...rows.map(({ record, id }) => ({ ...record, id })));
    if (rows.length < 500) return jobs;
  }
}

export async function getJob(id) {
  const row = unwrap(await admin.from('epm_jobs').select('record').eq('id', id).maybeSingle());
  return row?.record;
}

export async function saveJob(record, id) {
  const table = admin.from('epm_jobs');
  const query = id ? table.update({ record }).eq('id', id) : table.insert({ record });
  return unwrap(await query.select('id').single()).id;
}
