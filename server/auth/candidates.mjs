import { createHash } from 'node:crypto';
import { verifyGoogleUser } from './firebase-auth.mjs';
import { confirmationPolicy } from './confirmation.mjs';
import { randomToken } from '../crypto.mjs';
import { body, clientIp, redirect, reject } from '../http.mjs';
import { requireAuth } from './rbac.mjs';

function pkcePair() {
  const verifier = randomToken(32);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function jwtAal(accessToken) {
  try {
    const claims = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8'));
    return claims.aal === 'aal2' ? 'aal2' : 'aal1';
  } catch {
    return 'aal1';
  }
}

export function createCandidateAuth(supabase, sessions, config) {
  const { admin } = supabase;
  const mail = confirmationPolicy(config.authEmailsEnabled, (bucket, limit, windowSec) =>
    supabase.checkRateLimit(bucket, limit, windowSec),
  );
  const callbackUrl = config.origin + '/auth/google/callback';

  async function ensureProfile({ id, email, fullName = '', firebaseUid = null }) {
    const normalizedEmail = email.trim().toLowerCase();
    const { data: existing, error: readErr } = await admin
      .from('epm_profiles')
      .select('id, email, role, firebase_uid')
      .eq('id', id)
      .maybeSingle();
    if (readErr) reject(503, 'Could not load user profile.');
    if (existing) {
      if (firebaseUid && !existing.firebase_uid) {
        await admin.from('epm_profiles').update({ firebase_uid: firebaseUid }).eq('id', id);
      }
      return existing;
    }
    const { data: created, error: insErr } = await admin
      .from('epm_profiles')
      .insert({
        id,
        email: normalizedEmail,
        full_name: fullName,
        firebase_uid: firebaseUid,
        role: 'candidate',
      })
      .select('id, email, role, firebase_uid')
      .single();
    if (insErr) reject(503, 'Could not initialize user profile.');
    return created;
  }

  async function resolveFirebaseProfile(verified) {
    const { data: byUid } = await admin
      .from('epm_profiles')
      .select('id, email, role')
      .eq('firebase_uid', verified.firebaseUid)
      .maybeSingle();
    if (byUid) return byUid;

    const { data: byEmail } = await admin
      .from('epm_profiles')
      .select('id, email, role, firebase_uid')
      .eq('email', verified.email)
      .maybeSingle();
    if (byEmail) {
      await admin
        .from('epm_profiles')
        .update({ firebase_uid: verified.firebaseUid })
        .eq('id', byEmail.id);
      return byEmail;
    }

    const { data: created, error } = await admin.auth.admin.createUser({
      email: verified.email,
      email_confirm: true,
      user_metadata: { full_name: verified.fullName, provider: 'firebase_google' },
    });
    if (error || !created?.user?.id) reject(503, 'Could not provision user account.');
    return ensureProfile({
      id: created.user.id,
      email: verified.email,
      fullName: verified.fullName,
      firebaseUid: verified.firebaseUid,
    });
  }

  async function entitlementSummary(userId) {
    const nowIso = new Date().toISOString();
    const { data: subs } = await admin
      .from('subscriptions')
      .select('id, plan_id, status, credits_total, credits_remaining, starts_at, expires_at')
      .eq('user_id', userId)
      .eq('status', 'active')
      .gt('expires_at', nowIso)
      .order('expires_at', { ascending: true });
    const active = subs || [];
    const creditsRemaining = active.reduce((sum, s) => sum + s.credits_remaining, 0);
    return {
      creditsRemaining,
      activeSubscriptions: active,
      nearestExpiry: active[0]?.expires_at || null,
    };
  }

  async function route(req, res, url, session, json) {
    const path = url.pathname;
    const ip = clientIp(req, config.trustProxy);

    if (path === '/api/candidate/config' && req.method === 'GET') {
      const available = config.firebase || (await supabase.googleEnabled().catch(() => false));
      json(200, {
        google: Boolean(available),
        firebase: config.firebase,
        emailRegistration: mail.active,
        paymentsEnabled: Boolean(config.razorpay),
      });
      return true;
    }

    if (path === '/api/candidate/me' && req.method === 'GET') {
      requireAuth(session, 'Sign in to view your account.');
      const profile = supabase.unwrap(
        await admin
          .from('epm_profiles')
          .select('id, email, full_name, phone, location, experience, skills, role, notification_email, notification_in_app')
          .eq('id', session.userId)
          .single(),
        'Load profile',
      );
      const entitlement = await entitlementSummary(session.userId);
      json(200, { profile, entitlement });
      return true;
    }

    if (path === '/api/candidate/profile' && req.method === 'PUT') {
      requireAuth(session, 'Sign in to update your profile.');
      const input = await body(req);
      const updates = {
        full_name: String(input.full_name || '').trim().slice(0, 120),
        phone: String(input.phone || '').trim().slice(0, 24),
        location: String(input.location || '').trim().slice(0, 120),
        experience: String(input.experience || '').trim().slice(0, 120),
        skills: String(input.skills || '').trim().slice(0, 1000),
        notification_email: input.notification_email !== false,
        notification_in_app: input.notification_in_app !== false,
      };
      const updated = supabase.unwrap(
        await admin
          .from('epm_profiles')
          .update(updates)
          .eq('id', session.userId)
          .select('id, email, full_name, phone, location, experience, skills, role, notification_email, notification_in_app')
          .single(),
        'Update profile',
      );
      json(200, { profile: updated });
      return true;
    }

    if (path === '/api/candidate/firebase' && req.method === 'POST' && config.firebase) {
      const ok = await supabase.checkRateLimit('auth:firebase:' + ip, 25, 60);
      if (!ok) reject(429, 'Too many attempts. Try again in a minute.');
      const input = await body(req);
      const verified = await verifyGoogleUser(config.firebase, input?.idToken);
      if (!verified) reject(401, 'Google could not verify this account. Try signing in again.');
      const profile = await resolveFirebaseProfile(verified);
      await sessions.create(req, res, {
        userId: profile.id,
        role: profile.role,
        aal: 'aal1',
        ttlSeconds: Math.min(verified.seconds, 86400),
      });
      json(200, { ok: true, role: profile.role });
      return true;
    }

    if (path === '/api/candidate/logout' && req.method === 'POST') {
      await sessions.destroy(req, res);
      json(200, { ok: true });
      return true;
    }

    if (
      ['/api/candidate/register', '/api/candidate/login', '/api/candidate/resend'].includes(path) &&
      req.method === 'POST'
    ) {
      const allowed = await supabase.checkRateLimit('auth:ip:' + ip, 25, 60);
      if (!allowed) reject(429, 'Too many attempts. Try again in a minute.');
      const input = await body(req);
      const email = String(input?.email || '').trim().toLowerCase();
      const password = input?.password;

      if (path.endsWith('/resend')) {
        if (!email || email.length > 254) reject(400, 'Enter your registered email address.');
        await mail.reserve(email);
        const { error } = await supabase.authClient().resend({
          type: 'signup',
          email,
          options: { emailRedirectTo: config.origin + '/' },
        });
        if (error) reject(429, 'Could not resend the email. Try later or continue with Google.');
        json(200, { ok: true });
        return true;
      }

      if (
        email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof password !== 'string' ||
        password.length > 256
      ) {
        reject(400, 'Enter a valid email address and password.');
      }

      const registering = path.endsWith('/register');
      if (registering) {
        if (password.length < 10) reject(400, 'Choose a password of at least 10 characters.');
        await mail.reserve(email);
        const { data, error } = await supabase.authClient().signUp({
          email,
          password,
          options: { emailRedirectTo: config.origin + '/' },
        });
        if (error) {
          if (error.status === 429) reject(429, 'Too many requests. Try again later.');
          reject(400, 'Registration failed. Check your email address and password or sign in.');
        }
        if (data.user?.id) {
          await ensureProfile({ id: data.user.id, email: data.user.email || email });
        }
        if (!data.session) {
          json(200, { confirmEmail: true });
          return true;
        }
        const profile = await ensureProfile({ id: data.session.user.id, email });
        await sessions.create(req, res, {
          userId: profile.id,
          role: profile.role,
          aal: jwtAal(data.session.access_token),
          ttlSeconds: data.session.expires_in || 86400,
        });
        json(200, { ok: true, role: profile.role });
        return true;
      }

      const { data, error } = await supabase.authClient().signInWithPassword({ email, password });
      if (error) {
        if (error.status === 429) reject(429, 'Too many requests. Try again later.');
        if (error.code === 'email_not_confirmed') {
          if (!mail.active) {
            reject(403, 'This email is unconfirmed. Use your original link or continue with Google.');
          }
          json(403, { confirmEmail: true });
          return true;
        }
        reject(401, 'Unable to sign in. Check your email and password.');
      }
      if (!data.session?.user?.id) reject(401, 'Unable to start a session.');
      const profile = await ensureProfile({
        id: data.session.user.id,
        email: data.session.user.email || email,
      });
      await sessions.create(req, res, {
        userId: profile.id,
        role: profile.role,
        aal: jwtAal(data.session.access_token),
        ttlSeconds: data.session.expires_in || 86400,
      });
      json(200, { ok: true, role: profile.role });
      return true;
    }

    if (path === '/api/candidate/password-reset' && req.method === 'POST') {
      const allowed = await supabase.checkRateLimit('auth:reset:' + ip, 10, 300);
      if (!allowed) reject(429, 'Too many reset requests. Try again later.');
      const input = await body(req);
      const email = String(input?.email || '').trim().toLowerCase();
      if (!mail.active) reject(503, mail.paused);
      await mail.reserve(email);
      await supabase
        .authClient()
        .resetPasswordForEmail(email, { redirectTo: config.origin + '/' })
        .catch(() => null);
      json(200, { ok: true });
      return true;
    }

    if (path === '/auth/google' && req.method === 'GET') {
      const { verifier, challenge } = pkcePair();
      await sessions.saveOAuthState(res, verifier);
      const authorizeUrl = new URL('/auth/v1/authorize', config.supabase.url);
      authorizeUrl.searchParams.set('provider', 'google');
      authorizeUrl.searchParams.set('redirect_to', callbackUrl);
      authorizeUrl.searchParams.set('code_challenge', challenge);
      authorizeUrl.searchParams.set('code_challenge_method', 's256');
      redirect(res, authorizeUrl.toString());
      return true;
    }

    if (path === '/auth/google/callback' && req.method === 'GET') {
      const verifier = await sessions.consumeOAuthState(req, res);
      const code = url.searchParams.get('code');
      if (!verifier || !code) {
        redirect(res, '/?error=google');
        return true;
      }
      try {
        const tokenRes = await fetch(new URL('/auth/v1/token?grant_type=pkce', config.supabase.url), {
          method: 'POST',
          headers: {
            apikey: config.supabase.publishableKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
          signal: AbortSignal.timeout(12000),
        });
        if (!tokenRes.ok) {
          redirect(res, '/?error=google');
          return true;
        }
        const tokenData = await tokenRes.json();
        if (!tokenData.user?.id || !tokenData.user?.email) {
          redirect(res, '/?error=google');
          return true;
        }
        const profile = await ensureProfile({
          id: tokenData.user.id,
          email: tokenData.user.email,
          fullName: tokenData.user.user_metadata?.full_name || '',
        });
        await sessions.create(req, res, {
          userId: profile.id,
          role: profile.role,
          aal: jwtAal(tokenData.access_token),
          ttlSeconds: tokenData.expires_in || 86400,
        });
        redirect(res, profile.role === 'admin' ? '/admin' : profile.role === 'company' ? '/company' : '/jobs');
        return true;
      } catch {
        redirect(res, '/?error=google');
        return true;
      }
    }

    return false;
  }

  return { route, ensureProfile, entitlementSummary };
}
