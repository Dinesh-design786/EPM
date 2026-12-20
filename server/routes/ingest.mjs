import { hmacSha256Hex, safeEqualHex, safeEqualString } from '../crypto.mjs';
import { rawBody, reject } from '../http.mjs';
import { jobFingerprint, listing } from '../jobs.mjs';
import { log } from '../logger.mjs';

export function verifyIngestRequest(rawBuffer, headers, secret) {
  if (!secret) return false;
  const sig = headers['x-epm-signature'];
  if (sig) {
    const expected = hmacSha256Hex(secret, rawBuffer);
    return safeEqualHex(expected, String(sig).trim());
  }
  const key = headers['x-epm-ingest-key'];
  if (key) {
    return safeEqualString(secret, String(key).trim());
  }
  return false;
}

export function createIngestRoutes(supabase, config) {
  const { admin, unwrap } = supabase;

  async function route(req, res, url, _session, json) {
    if (url.pathname !== '/api/ingest/jobs' || req.method !== 'POST') return false;
    if (!config.ingestSecret) {
      reject(503, 'Job ingestion endpoint is disabled (set EPM_INGEST_SECRET).');
    }

    const raw = await rawBody(req, 512000);
    if (!verifyIngestRequest(raw, req.headers, config.ingestSecret)) {
      log.warn('Rejected unauthorized ingestion request');
      reject(401, 'Invalid ingestion credentials.');
    }

    let payload;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      reject(400, 'Invalid JSON ingestion payload.');
    }

    const sourceName = String(payload?.source || '').trim().slice(0, 120);
    const items = Array.isArray(payload?.jobs) ? payload.jobs : null;
    if (!sourceName || !items || items.length > 200) {
      reject(400, 'Provide a source name and a jobs array (max 200 items per batch).');
    }

    const source = unwrap(
      await admin
        .from('job_sources')
        .upsert({ name: sourceName, kind: payload.kind || 'api', last_sync_at: new Date().toISOString() }, { onConflict: 'name' })
        .select('id')
        .single(),
      'Upsert job source',
    );

    const run = unwrap(
      await admin
        .from('import_runs')
        .insert({ source_id: source.id, status: 'running', discovered: items.length })
        .select('id')
        .single(),
      'Create import run',
    );

    let imported = 0;
    let duplicates = 0;
    let failed = 0;
    const logs = [];
    const nowIso = new Date().toISOString();

    for (const rawItem of items) {
      try {
        // Never auto-publish automated imports; force Pending Review.
        const job = listing(rawItem, null, { forceStatus: 'Pending Review' });
        const fingerprint = jobFingerprint(job);
        const { error } = await admin.from('jobs').insert({
          ...job,
          source_id: source.id,
          fingerprint,
          discovered_at: nowIso,
          last_verified_at: nowIso,
        });
        if (error) {
          if (error.code === '23505') {
            duplicates++;
            logs.push({ run_id: run.id, fingerprint, outcome: 'duplicate', error: '' });
          } else {
            failed++;
            logs.push({ run_id: run.id, fingerprint, outcome: 'rejected', error: error.code || 'db_error' });
          }
        } else {
          imported++;
          logs.push({ run_id: run.id, fingerprint, outcome: 'imported', error: '' });
        }
      } catch (err) {
        failed++;
        logs.push({ run_id: run.id, fingerprint: null, outcome: 'rejected', error: err.message });
      }
    }

    if (logs.length) await admin.from('job_import_logs').insert(logs);
    const status = failed === items.length && items.length > 0 ? 'failed' : failed > 0 ? 'partial' : 'completed';
    await admin
      .from('import_runs')
      .update({ status, imported, duplicates, failed, finished_at: new Date().toISOString() })
      .eq('id', run.id);

    json(200, { runId: run.id, status, discovered: items.length, imported, duplicates, failed });
    return true;
  }

  return { route };
}
