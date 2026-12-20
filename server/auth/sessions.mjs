import { randomToken, sha256Buffer } from '../crypto.mjs';
import { cookieValue, setCookie } from '../http.mjs';

export const SESSION_COOKIE = 'epm_sid';
export const OAUTH_STATE_COOKIE = 'epm_oauth_state';

export function createSessionStore(supabase, config) {
  const { admin } = supabase;
  const secure = config.secure;

  async function create(req, res, { userId, role, aal = 'aal1', ttlSeconds = 86400 }) {
    const oldToken = cookieValue(req, SESSION_COOKIE);
    if (oldToken) await destroyByToken(oldToken);

    const token = randomToken(32);
    const tokenHash = '\\x' + sha256Buffer(token).toString('hex');
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

    const { error } = await admin.from('epm_sessions').insert({
      token_hash: tokenHash,
      user_id: userId,
      role,
      aal,
      expires_at: expiresAt,
    });
    if (error) throw Object.assign(Error('Could not create session.'), { status: 503 });

    setCookie(res, SESSION_COOKIE, token, {
      maxAge: ttlSeconds,
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      path: '/',
    });
    return { userId, role, aal, expiresAt };
  }

  async function read(req) {
    const token = cookieValue(req, SESSION_COOKIE);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const tokenHash = '\\x' + sha256Buffer(token).toString('hex');
    const { data, error } = await admin
      .from('epm_sessions')
      .select('user_id, role, aal, expires_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();
    if (error || !data) return null;
    if (new Date(data.expires_at).getTime() <= Date.now()) {
      await destroyByToken(token);
      return null;
    }
    return {
      userId: data.user_id,
      role: data.role,
      aal: data.aal,
      expiresAt: data.expires_at,
    };
  }

  async function destroyByToken(token) {
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return;
    const tokenHash = '\\x' + sha256Buffer(token).toString('hex');
    await admin.from('epm_sessions').delete().eq('token_hash', tokenHash);
  }

  async function destroy(req, res) {
    const token = cookieValue(req, SESSION_COOKIE);
    await destroyByToken(token);
    setCookie(res, SESSION_COOKIE, '', {
      maxAge: 0,
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      path: '/',
    });
  }

  async function saveOAuthState(res, codeVerifier, ttlSeconds = 600) {
    const state = randomToken(32);
    const stateHash = '\\x' + sha256Buffer(state).toString('hex');
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    const { error } = await admin.from('epm_oauth_states').insert({
      state_hash: stateHash,
      code_verifier: codeVerifier,
      expires_at: expiresAt,
    });
    if (error) throw Object.assign(Error('Could not initialize Google sign-in.'), { status: 503 });
    setCookie(res, OAUTH_STATE_COOKIE, state, {
      maxAge: ttlSeconds,
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      path: '/auth/google',
    });
    return state;
  }

  async function consumeOAuthState(req, res) {
    const state = cookieValue(req, OAUTH_STATE_COOKIE);
    setCookie(res, OAUTH_STATE_COOKIE, '', {
      maxAge: 0,
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      path: '/auth/google',
    });
    if (!state || !/^[a-f0-9]{64}$/.test(state)) return null;
    const stateHash = '\\x' + sha256Buffer(state).toString('hex');
    const { data, error } = await admin
      .from('epm_oauth_states')
      .delete()
      .eq('state_hash', stateHash)
      .select('code_verifier, expires_at')
      .maybeSingle();
    if (error || !data) return null;
    if (new Date(data.expires_at).getTime() <= Date.now()) return null;
    return data.code_verifier;
  }

  return { create, read, destroy, saveOAuthState, consumeOAuthState };
}
