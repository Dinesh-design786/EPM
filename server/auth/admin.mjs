import { body, clientIp, reject } from '../http.mjs';
import { requireAdmin } from './rbac.mjs';

export function createAdminAuth(supabase, sessions, config) {
  const { admin } = supabase;

  async function route(req, res, path, session, json) {
    if (path === '/api/login' && req.method === 'POST') {
      const ip = clientIp(req, config.trustProxy);
      const allowed = await supabase.checkRateLimit('admin:login:' + ip, 8, 60);
      if (!allowed) reject(429, 'Try again in one minute.');

      const input = await body(req);
      const email = String(input?.email || '').trim().toLowerCase();
      const password = String(input?.password || '');
      const mfaCode = String(input?.mfaCode || '').trim();
      if (!email || !password) reject(400, 'Enter your admin email and password.');

      const auth = supabase.authClient();
      const { data, error } = await auth.signInWithPassword({ email, password });
      if (error || !data?.session?.user?.id) {
        reject(401, 'Invalid admin credentials.');
      }

      const { data: profile } = await admin
        .from('epm_profiles')
        .select('id, role')
        .eq('id', data.session.user.id)
        .maybeSingle();

      if (!profile || profile.role !== 'admin') {
        reject(403, 'This account does not have administrator privileges.');
      }

      let aal = 'aal1';
      try {
        const claims = JSON.parse(
          Buffer.from(data.session.access_token.split('.')[1], 'base64url').toString('utf8'),
        );
        if (claims.aal === 'aal2') aal = 'aal2';
      } catch {
        aal = 'aal1';
      }

      if (config.requireAdminMfa && aal !== 'aal2') {
        const factorsRes = await auth.mfa.listFactors();
        const totp = factorsRes.data?.totp?.find((f) => f.status === 'verified');
        if (!totp) {
          reject(403, 'Enroll a TOTP MFA factor in Supabase Auth before signing in as admin.');
        }
        if (!mfaCode) {
          json(401, { mfaRequired: true, error: 'Enter your 6-digit authenticator code.' });
          return true;
        }
        const challenge = await auth.mfa.challenge({ factorId: totp.id });
        if (challenge.error) reject(401, 'Could not start MFA challenge.');
        const verify = await auth.mfa.verify({
          factorId: totp.id,
          challengeId: challenge.data.id,
          code: mfaCode,
        });
        if (verify.error) reject(401, 'Invalid authenticator code.');
        aal = 'aal2';
      }

      await sessions.create(req, res, {
        userId: profile.id,
        role: 'admin',
        aal,
        ttlSeconds: 8 * 3600,
      });
      await supabase.audit(profile.id, 'admin_login', 'profile', profile.id, { aal });
      json(200, { ok: true, aal });
      return true;
    }

    if (path === '/api/admin/logout' && req.method === 'POST') {
      if (session?.role === 'admin') {
        await supabase.audit(session.userId, 'admin_logout', 'profile', session.userId);
      }
      await sessions.destroy(req, res);
      json(200, { ok: true });
      return true;
    }

    if (path.startsWith('/api/admin/')) {
      requireAdmin(session, config.requireAdminMfa);
    }

    return false;
  }

  return { route };
}
