import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { body, reject } from '../http.mjs';
const password = process.env.EPM_ADMIN_PASSWORD;
if (!password || password.length < 12)
  throw Error('Start with the launcher and enter an admin password of at least 12 characters.');
const sessions = new Map();
const failures = [];
const digest = (value) => createHash('sha256').update(value).digest();
const secret = digest(password);
export async function adminRoute(req, res, path, json) {
  const method = req.method;
  const token = /(?:^|; *)epm_session=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
  if (path === '/api/login' && method === 'POST') {
    while (failures.length && failures[0] < Date.now() - 60000) failures.shift();
    if (failures.length >= 8) reject(429, 'Try again in one minute.');
    const input = await body(req);
    if (!timingSafeEqual(secret, digest(String(input?.password || '')))) {
      failures.push(Date.now());
      reject(401, 'Incorrect password.');
    }
    const id = randomBytes(32).toString('hex');
    sessions.set(id, Date.now() + 8 * 3600000);
    res.setHeader(
      'Set-Cookie',
      'epm_session=' + id + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800',
    );
    json(200, { ok: true });
    return true;
  }
  if (path.startsWith('/api/admin/') && !(sessions.get(token) > Date.now()))
    reject(401, 'Sign in to manage listings.');
  if (path === '/api/admin/logout' && method === 'POST') {
    sessions.delete(token);
    res.setHeader('Set-Cookie', 'epm_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    json(200, { ok: true });
    return true;
  }
  return false;
}
