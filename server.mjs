import http from 'node:http';
import { loadConfig } from './server/config.mjs';
import { log } from './server/logger.mjs';
import { createSupabase } from './server/db/supabase.mjs';
import { createJobRepository } from './server/db/jobs.mjs';
import { createSessionStore } from './server/auth/sessions.mjs';
import { createCandidateAuth } from './server/auth/candidates.mjs';
import { createAdminAuth } from './server/auth/admin.mjs';
import { createResumeStorage } from './server/storage.mjs';
import { createJobRoutes } from './server/routes/jobs.mjs';
import { createPaymentRoutes } from './server/routes/payments.mjs';
import { createApplicationRoutes } from './server/routes/applications.mjs';
import { createResumeRoutes } from './server/routes/resumes.mjs';
import { createAiRoutes } from './server/routes/ai.mjs';
import { createIngestRoutes } from './server/routes/ingest.mjs';
import { redirect, reject } from './server/http.mjs';
import { serveFile } from './server/static.mjs';

const config = loadConfig();
const supabase = createSupabase(config);
const jobRepo = createJobRepository(supabase);
const sessions = createSessionStore(supabase, config);
const storage = createResumeStorage(supabase, config);

const candidates = createCandidateAuth(supabase, sessions, config);
const adminAuth = createAdminAuth(supabase, sessions, config);
const jobRoutes = createJobRoutes(supabase, jobRepo, config);
const paymentRoutes = createPaymentRoutes(supabase, config);
const applicationRoutes = createApplicationRoutes(supabase, storage, config);
const resumeRoutes = createResumeRoutes(storage, supabase);
const aiRoutes = createAiRoutes(supabase, jobRepo, config);
const ingestRoutes = createIngestRoutes(supabase, config);

// Machine-to-machine routes authenticated cryptographically (no browser Origin header)
const MACHINE_ROUTES = new Set(['/api/payments/razorpay/webhook', '/api/ingest/jobs']);

function applySecurityHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' https://www.gstatic.com https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://*.supabase.co https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.razorpay.com; frame-src https://api.razorpay.com https://*.firebaseapp.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  );
  if (config.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  function json(status, value) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
  }

  applySecurityHeaders(res);

  try {
    const url = new URL(req.url, config.origin);
    const path = url.pathname;
    const method = req.method;

    // Health & readiness probes (safe for load balancers)
    if (path === '/healthz' && method === 'GET') {
      return json(200, { ok: true, service: 'epm-referral-community' });
    }
    if (path === '/readyz' && method === 'GET') {
      const dbOk = await supabase.ping();
      return json(dbOk ? 200 : 503, { ok: dbOk, supabase: dbOk });
    }

    const requestHost = (config.trustProxy && req.headers['x-forwarded-host']) || req.headers.host;
    if (requestHost !== config.originHost && !MACHINE_ROUTES.has(path)) {
      reject(403, 'Invalid host header.');
    }

    if (method !== 'GET' && method !== 'HEAD' && !MACHINE_ROUTES.has(path)) {
      if (req.headers.origin !== config.origin) {
        reject(403, 'Invalid request origin.');
      }
    }

    // Machine-to-machine routes run before cookie sessions
    if (await ingestRoutes.route(req, res, url, null, json)) return;
    if (path === '/api/payments/razorpay/webhook') {
      if (await paymentRoutes.route(req, res, url, null, json)) return;
    }

    const session = await sessions.read(req);

    if (await candidates.route(req, res, url, session, json)) return;
    if (await adminAuth.route(req, res, path, session, json)) return;

    // Page-level session gates
    if (method === 'GET') {
      const isProtectedPage = ['/jobs', '/jobs.html', '/resume', '/resume.html'].includes(path);
      const isCompanyPage = ['/company', '/company.html'].includes(path);
      const isEntryPage = ['/', '/index.html'].includes(path);

      if (isProtectedPage && !session) return redirect(res, '/');
      if (isCompanyPage && (!session || !['company', 'admin'].includes(session.role))) {
        return redirect(res, '/');
      }
      if (isEntryPage && session) {
        const dest = session.role === 'admin' ? '/admin' : session.role === 'company' ? '/company' : '/jobs';
        return redirect(res, dest);
      }
    }

    if (await jobRoutes.route(req, res, url, session, json)) return;
    if (await paymentRoutes.route(req, res, url, session, json)) return;
    if (await applicationRoutes.route(req, res, url, session, json)) return;
    if (await resumeRoutes.route(req, res, url, session, json)) return;
    if (await aiRoutes.route(req, res, url, session, json)) return;

    if (method !== 'GET' && method !== 'HEAD') reject(404, 'Not found.');
    await serveFile(path, req, res);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) {
      log.error('Unhandled request error', { method: req.method, path: req.url, status, error: err.message });
    }
    json(status, { error: err.status ? err.message : 'Unable to complete the request.' });
  } finally {
    if (req.url !== '/healthz' && req.url !== '/readyz') {
      log.info('http_request', {
        method: req.method,
        path: req.url.split('?')[0],
        status: res.statusCode,
        ms: Date.now() - started,
      });
    }
  }
});

server.listen(config.port, config.host, () => {
  log.info('EPM server started', {
    origin: config.origin,
    host: config.host,
    port: config.port,
    payments: Boolean(config.razorpay),
    ingest: Boolean(config.ingestSecret),
    aiPersistence: Boolean(config.encryptionKey),
    adminMfaRequired: config.requireAdminMfa,
  });
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    log.info('Shutting down gracefully', { signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
  });
}
