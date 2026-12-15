import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { enabled, authClient, googleEnabled } from '../db/supabase.mjs';
import { firebaseConfig, verifyGoogleUser } from './firebase-auth.mjs';
import { confirmationPolicy } from './confirmation.mjs';

const derive = promisify(scrypt);
const random = () => randomBytes(32).toString('hex');
const cookie = (req, name) =>
  (req.headers.cookie || '')
    .split('; ')
    .find((s) => s.startsWith(name + '='))
    ?.slice(name.length + 1);
const redirect = (res, to) => {
  res.writeHead(303, { Location: to });
  res.end();
};
import { reject as fail } from '../http.mjs';

export function candidateAuth(db, origin, body) {
  db.exec(`CREATE TABLE IF NOT EXISTS candidates(
    id INTEGER PRIMARY KEY, email TEXT NOT NULL, salt TEXT, hash TEXT, google_sub TEXT UNIQUE);
    CREATE UNIQUE INDEX IF NOT EXISTS email_login ON candidates(email) WHERE hash IS NOT NULL;`);
  const sessions = new Map(),
    states = new Map();
  const attempts = [];
  const mail = confirmationPolicy(process.env.EPM_AUTH_EMAILS === 'true');
  const google = enabled || Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  const callback = origin + '/auth/google/callback';
  function session(req) {
    const item = sessions.get(cookie(req, 'candidate'));
    return item && item.until > Date.now() ? item.id : null;
  }
  function login(req, res, id, seconds = 86400) {
    sessions.delete(cookie(req, 'candidate'));
    const token = random();
    sessions.set(token, { id, until: Date.now() + seconds * 1000 });
    res.setHeader(
      'Set-Cookie',
      'candidate=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + seconds,
    );
  }
  const cleanup = setInterval(() => {
    for (const cache of [sessions, states])
      for (const [key, v] of cache) if (v.until <= Date.now()) cache.delete(key);
  }, 60000);
  cleanup.unref();
  async function route(req, res, url, json) {
    const path = url.pathname;
    if (path === '/api/candidate/config' && req.method === 'GET') {
      const available = firebaseConfig || (enabled ? await googleEnabled().catch(() => false) : google);
      json(200, { google: Boolean(available), firebase: firebaseConfig, emailRegistration: !enabled || mail.active });
    } else if (path === '/api/candidate/firebase' && req.method === 'POST' && firebaseConfig) {
      const input = await body(req);
      const user = await verifyGoogleUser(input?.idToken);
      if (!user) fail(401, 'Google could not verify this account. Try signing in again.');
      login(req, res, user.id, user.seconds);
      json(200, { ok: true });
    } else if (path === '/api/candidate/logout' && req.method === 'POST') {
      sessions.delete(cookie(req, 'candidate'));
      res.setHeader('Set-Cookie', 'candidate=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
      json(200, { ok: true });
    } else if (
      ['/api/candidate/register', '/api/candidate/login', '/api/candidate/resend'].includes(path) &&
      req.method === 'POST'
    ) {
      while (attempts.length && attempts[0] < Date.now() - 60000) attempts.shift();
      if (attempts.length >= 25) fail(429, 'Too many attempts. Try again in a minute.');
      attempts.push(Date.now());
      const input = await body(req);
      const email = String(input?.email || '')
          .trim()
          .toLowerCase(),
        password = input?.password;
      if (path.endsWith('/resend')) {
        if (!enabled || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
          fail(400, 'Enter your registered email address.');
        mail.reserve(email);
        const { error } = await authClient().resend({
          type: 'signup',
          email,
          options: { emailRedirectTo: origin + '/' },
        });
        if (error) fail(429, 'Could not resend the email. Try later or continue with Google.');
        json(200, { ok: true });
        return true;
      }
      if (
        email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof password !== 'string' ||
        password.length > 256
      )
        fail(400, 'Enter a valid email address and password.');
      let id;
      if (enabled) {
        const registering = path.endsWith('/register');
        if (registering && password.length < 10)
          fail(400, 'Choose a password of at least 10 characters.');
        if (registering) mail.reserve(email);
        const auth = authClient();
        const { data, error } = registering
          ? await auth.signUp({ email, password, options: { emailRedirectTo: origin + '/' } })
          : await auth.signInWithPassword({ email, password });
        if (error) {
          if (error.status === 429) fail(429, 'Too many requests. Try again later.');
          if (error.code === 'email_not_confirmed') {
            if (!mail.active) fail(403, 'This email is unconfirmed. Use your original link or continue with Google.');
            json(403, { confirmEmail: true });
            return true;
          }
          if (registering)
            fail(400, 'Registration failed. Check your email address and password or sign in.');
          fail(401, 'Unable to sign in. Check your email and password.');
        }
        if (!data.session && registering) {
          json(200, { confirmEmail: true });
          return true;
        }
        if (!data.session?.user?.id) fail(401, 'Unable to start a session.');
        login(req, res, data.session.user.id, data.session.expires_in);
        json(200, { ok: true });
        return true;
      }
      if (path.endsWith('/register')) {
        if (password.length < 10) fail(400, 'Choose a password of at least 10 characters.');
        const salt = random(),
          hash = (await derive(password, salt, 64)).toString('hex');
        const row = db
          .prepare('INSERT OR IGNORE INTO candidates(email,salt,hash) VALUES (?,?,?)')
          .run(email, salt, hash);
        if (!row.changes) fail(409, 'An email account already exists. Please sign in.');
        id = Number(row.lastInsertRowid);
      } else {
        const user = db
          .prepare('SELECT * FROM candidates WHERE email=? AND hash IS NOT NULL')
          .get(email);
        const actual = await derive(password, user?.salt || 'epm-candidate-login', 64);
        if (!user || !timingSafeEqual(actual, Buffer.from(user.hash, 'hex')))
          fail(401, 'Email or password is incorrect.');
        id = user.id;
      }
      login(req, res, id);
      json(200, { ok: true });
    } else if (path === '/auth/google' && req.method === 'GET' && google) {
      const state = random();
      states.set(state, { until: Date.now() + 600000 });
      res.setHeader(
        'Set-Cookie',
        'google_state=' + state + '; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=600',
      );
      if (enabled) {
        const auth = authClient();
        const { data, error } = await auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: callback, skipBrowserRedirect: true },
        });
        if (error || !data.url) return googleError();
        states.get(state).auth = auth;
        redirect(res, data.url);
        return true;
      }
      const args = new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID,
        redirect_uri: callback,
        response_type: 'code',
        scope: 'openid email',
        state,
      });
      redirect(res, 'https://accounts.google.com/o/oauth2/v2/auth?' + args);
    } else if (path === '/auth/google/callback' && req.method === 'GET') {
      const state = enabled ? cookie(req, 'google_state') : url.searchParams.get('state');
      if (
        !google ||
        !state ||
        cookie(req, 'google_state') !== state ||
        !(states.get(state)?.until > Date.now())
      )
        return googleError();
      const attempt = states.get(state);
      states.delete(state);
      const code = url.searchParams.get('code');
      if (!code) return googleError();
      try {
        if (enabled) {
          const { data, error } = await attempt.auth.exchangeCodeForSession(code);
          if (error || !data.session?.user?.id) return googleError();
          login(req, res, data.session.user.id, data.session.expires_in);
          redirect(res, '/jobs');
          return true;
        }
        const token = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          signal: AbortSignal.timeout(12000),
          body: new URLSearchParams({
            code,
            client_id: process.env.GOOGLE_CLIENT_ID,
            client_secret: process.env.GOOGLE_CLIENT_SECRET,
            redirect_uri: callback,
            grant_type: 'authorization_code',
          }),
        });
        if (!token.ok) return googleError();
        const { access_token } = await token.json();
        const info = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
          signal: AbortSignal.timeout(12000),
          headers: { Authorization: 'Bearer ' + access_token },
        });
        if (!info.ok) return googleError();
        const profile = await info.json();
        if (!profile.sub || !profile.email || profile.email_verified !== true) return googleError();
        const user = db
          .prepare(
            'INSERT INTO candidates(email,google_sub) VALUES (?,?) ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email RETURNING id',
          )
          .get(profile.email, profile.sub);
        login(req, res, user.id);
        redirect(res, '/jobs');
      } catch {
        return googleError();
      }
    } else return false;
    return true;
    function googleError() {
      redirect(res, '/?error=google');
      return true;
    }
  }
  return { route, session };
}
