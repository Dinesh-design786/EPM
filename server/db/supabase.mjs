import { createClient } from '@supabase/supabase-js';
import { log } from '../logger.mjs';
import { reject } from '../http.mjs';

export function createSupabase(config) {
  const { url, publishableKey, secretKey } = config.supabase;
  const authOptions = { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false };
  const admin = createClient(url, secretKey, { auth: authOptions });

  function authClient() {
    return createClient(url, publishableKey, {
      auth: { ...authOptions, flowType: 'pkce' },
    }).auth;
  }

  function unwrap({ data, error }, context = 'Supabase request') {
    if (error) {
      log.error(context + ' failed', { code: error.code, message: error.message });
      reject(503, 'Database service unavailable. Verify Supabase schema and keys.');
    }
    return data;
  }

  async function googleEnabled() {
    const response = await fetch(new URL('/auth/v1/settings', url), {
      headers: { apikey: publishableKey },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    return (await response.json()).external?.google === true;
  }

  async function checkRateLimit(bucket, limit, windowSeconds) {
    const { data, error } = await admin.rpc('epm_check_rate_limit', {
      p_bucket: bucket,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (error) {
      log.error('Rate limit RPC failed', { code: error.code, bucket });
      reject(503, 'Service temporarily unavailable.');
    }
    return data === true;
  }

  async function audit(actorId, action, targetType, targetId, metadata = {}) {
    const { error } = await admin.from('admin_audit_logs').insert({
      actor_id: actorId || null,
      action,
      target_type: targetType,
      target_id: String(targetId),
      metadata,
    });
    if (error) {
      log.error('Audit log write failed', { code: error.code, action, targetType, targetId });
    }
  }

  async function ping() {
    const { error } = await admin.from('plans').select('id').limit(1);
    return !error;
  }

  return { admin, authClient, unwrap, googleEnabled, checkRateLimit, audit, ping };
}
