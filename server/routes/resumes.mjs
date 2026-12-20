import { rawBody, reject } from '../http.mjs';
import { requireAuth } from '../auth/rbac.mjs';

export function createResumeRoutes(storage, supabase) {
  async function route(req, res, url, session, json) {
    if (url.pathname === '/api/resumes/upload' && req.method === 'POST') {
      requireAuth(session, 'Sign in to upload your résumé.');
      const ok = await supabase.checkRateLimit('resume:upload:' + session.userId, 20, 3600);
      if (!ok) reject(429, 'Upload limit reached. Try again later.');
      const filename = req.headers['x-resume-filename'] || 'resume.pdf';
      const buffer = await rawBody(req, 5 * 1024 * 1024);
      const uploaded = await storage.upload(session.userId, filename, buffer);
      json(201, uploaded);
      return true;
    }
    return false;
  }

  return { route };
}
