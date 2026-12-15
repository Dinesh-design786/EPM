import http from 'node:http';
import { candidateAuth } from './server/auth/candidates.mjs';
import { adminRoute } from './server/auth/admin.mjs';
import { body, reject } from './server/http.mjs';
import { db, jobs } from './server/db/jobs.mjs';
import { listing } from './server/jobs.mjs';
import { serveFile } from './server/static.mjs';

const port = Number(process.env.EPM_PORT || 4173);
const origin = 'http://127.0.0.1:' + port;
const candidates = candidateAuth(db, origin, body);
http
  .createServer(async (req, res) => {
    function json(status, value) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (req.headers.host !== new URL(origin).host)
        reject(403, 'Use the local address printed by the launcher.');
      const path = new URL(req.url, origin).pathname;
      const method = req.method;
      if (method !== 'GET' && req.headers.origin !== origin) reject(403, 'Invalid request origin.');
      if (await candidates.route(req, res, new URL(req.url, origin), json)) return;
      const signedIn = Boolean(candidates.session(req));
      if (path === '/api/jobs' && !signedIn) reject(401, 'Sign in to browse jobs.');
      if (
        method === 'GET' &&
        ((['/jobs', '/jobs.html', '/resume', '/resume.html'].includes(path) && !signedIn) ||
          (['/', '/index.html'].includes(path) && signedIn))
      ) {
        res.writeHead(303, { Location: signedIn ? '/jobs' : '/' });
        return res.end();
      }

      if (await adminRoute(req, res, path, json)) return;
      if ((path === '/api/jobs' || path === '/api/admin/jobs') && method === 'GET') {
        return json(200, await jobs.listJobs(path === '/api/jobs'));
      }
      const match = /^\/api\/admin\/jobs\/(\d+)$/.exec(path);
      if ((match && method === 'PUT') || (path === '/api/admin/jobs' && method === 'POST')) {
        const input = await body(req);

        const jobId = match?.[1];
        const previous = jobId && (await jobs.getJob(jobId));
        if (jobId && !previous) reject(404, 'Listing not found.');
        const job = listing(input, previous);
        const id = await jobs.saveJob(job, jobId);
        return json(200, { ...job, id });
      }
      if (method !== 'GET') reject(404, 'Page not found.');
      serveFile(path, res);
    } catch (err) {
      json(err.status || 500, { error: err.status ? err.message : 'Unable to complete the request.' });
    }
  })
  .listen(port, '127.0.0.1', () =>
    console.log('Candidate board: ' + origin + '\nAdmin workspace: ' + origin + '/admin'),
  );
