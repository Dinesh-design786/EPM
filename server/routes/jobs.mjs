import { liveOpenings, pageOf } from '../db/openings.mjs';
import { body, reject } from '../http.mjs';
import { JOB_STATUSES, jobFingerprint, listing } from '../jobs.mjs';
import { requireAdmin, requireAuth } from '../auth/rbac.mjs';

export function createJobRoutes(supabase, jobRepo, config) {
  const { admin, unwrap } = supabase;

  async function route(req, res, url, session, json) {
    const path = url.pathname;
    const method = req.method;

    // Candidate job search/filter/pagination (server-side SQL FTS + indexes)
    if (path === '/api/jobs' && method === 'GET') {
      requireAuth(session, 'Sign in to browse jobs.');
      const params = url.searchParams;
      if (params.get('source') === 'employers') {
        return json(200, pageOf(await liveOpenings(), params));
      }
      const result = await jobRepo.queryJobs({
        publishedOnly: true,
        q: params.get('q') || '',
        category: params.get('category') || '',
        city: params.get('city') || '',
        state: params.get('state') || '',
        mode: params.get('mode') || '',
        employment: params.get('employment') || '',
        sort: params.get('sort') || 'newest',
        page: params.get('page') || 1,
        pageSize: params.get('pageSize') || 20,
      });
      if (params.get('facets') === '1') {
        result.facets = { cities: await jobRepo.listCities() };
      }
      json(200, result);
      return true;
    }

    const publicJobMatch = /^\/api\/jobs\/(\d+)$/.exec(path);
    if (publicJobMatch && method === 'GET') {
      requireAuth(session, 'Sign in to view this role.');
      const id = Number(publicJobMatch[1]);
      if (id >= 10000000000) {
        const opening = (await liveOpenings()).find((job) => job.id === id);
        if (!opening) reject(404, 'Listing unavailable.');
        return json(200, opening);
      }
      const job = await jobRepo.getJob(id);
      if (!job || job.status !== 'Published') reject(404, 'Listing not found.');
      json(200, job);
      return true;
    }

    // Candidate saved jobs persistence
    if (path === '/api/saved-jobs' && method === 'GET') {
      requireAuth(session, 'Sign in to view saved jobs.');
      const rows = unwrap(
        await admin
          .from('saved_jobs')
          .select('job_id, created_at, jobs(*)')
          .eq('user_id', session.userId)
          .order('created_at', { ascending: false }),
        'Load saved jobs',
      );
      json(
        200,
        (rows || [])
          .filter((r) => r.jobs && r.jobs.status === 'Published')
          .map((r) => ({ ...r.jobs, saved_at: r.created_at })),
      );
      return true;
    }

    const savedMatch = /^\/api\/saved-jobs\/(\d+)$/.exec(path);
    if (savedMatch && (method === 'PUT' || method === 'POST')) {
      requireAuth(session, 'Sign in to save jobs.');
      const jobId = Number(savedMatch[1]);
      const job = await jobRepo.getJob(jobId);
      if (!job || job.status !== 'Published') reject(404, 'Listing not found.');
      unwrap(
        await admin
          .from('saved_jobs')
          .upsert({ user_id: session.userId, job_id: jobId }, { onConflict: 'user_id,job_id' }),
        'Save job',
      );
      json(200, { saved: true, jobId });
      return true;
    }
    if (savedMatch && method === 'DELETE') {
      requireAuth(session, 'Sign in to manage saved jobs.');
      unwrap(
        await admin
          .from('saved_jobs')
          .delete()
          .eq('user_id', session.userId)
          .eq('job_id', Number(savedMatch[1])),
        'Remove saved job',
      );
      json(200, { saved: false, jobId: Number(savedMatch[1]) });
      return true;
    }

    // Admin routes (already MFA-guarded by admin.mjs, double-checked here)
    if (path === '/api/admin/overview' && method === 'GET') {
      requireAdmin(session, config.requireAdminMfa);
      const [users, activeSubs, jobsCount, pendingCount, appsCount, payments] = await Promise.all([
        admin.from('epm_profiles').select('id', { count: 'exact', head: true }),
        admin
          .from('subscriptions')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'active')
          .gt('expires_at', new Date().toISOString()),
        admin.from('jobs').select('id', { count: 'exact', head: true }).eq('status', 'Published'),
        admin.from('jobs').select('id', { count: 'exact', head: true }).eq('status', 'Pending Review'),
        admin.from('applications').select('id', { count: 'exact', head: true }),
        admin.from('payments').select('amount_paise').eq('status', 'captured'),
      ]);
      const revenuePaise = (payments.data || []).reduce((sum, p) => sum + (p.amount_paise || 0), 0);
      json(200, {
        candidates: users.count || 0,
        activeSubscriptions: activeSubs.count || 0,
        publishedJobs: jobsCount.count || 0,
        pendingReviewJobs: pendingCount.count || 0,
        applications: appsCount.count || 0,
        revenueInr: revenuePaise / 100,
      });
      return true;
    }

    if (path === '/api/admin/audit-logs' && method === 'GET') {
      requireAdmin(session, config.requireAdminMfa);
      const rows = unwrap(
        await admin
          .from('admin_audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100),
        'Load audit logs',
      );
      json(200, rows || []);
      return true;
    }

    if (path === '/api/admin/jobs' && method === 'GET') {
      requireAdmin(session, config.requireAdminMfa);
      const result = await jobRepo.queryJobs({
        publishedOnly: false,
        status: url.searchParams.get('status') || '',
        q: url.searchParams.get('q') || '',
        page: url.searchParams.get('page') || 1,
        pageSize: url.searchParams.get('pageSize') || 50,
      });
      json(200, result);
      return true;
    }

    const adminJobMatch = /^\/api\/admin\/jobs\/(\d+)$/.exec(path);
    if ((adminJobMatch && method === 'PUT') || (path === '/api/admin/jobs' && method === 'POST')) {
      requireAdmin(session, config.requireAdminMfa);
      const input = await body(req);
      const jobId = adminJobMatch?.[1] || null;
      const previous = jobId ? await jobRepo.getJob(jobId) : null;
      if (jobId && !previous) reject(404, 'Listing not found.');
      const job = listing(input, previous);
      if (!previous?.fingerprint) job.fingerprint = jobFingerprint(job);
      const saved = await jobRepo.saveJob(job, jobId, session.userId);
      await supabase.audit(session.userId, jobId ? 'job_updated' : 'job_created', 'job', saved.id, {
        status: saved.status,
        title: saved.title,
      });
      json(200, saved);
      return true;
    }

    const statusMatch = /^\/api\/admin\/jobs\/(\d+)\/status$/.exec(path);
    if (statusMatch && method === 'POST') {
      requireAdmin(session, config.requireAdminMfa);
      const input = await body(req);
      const nextStatus = String(input?.status || '');
      if (!JOB_STATUSES.includes(nextStatus)) reject(400, 'Invalid job status.');
      const previous = await jobRepo.getJob(statusMatch[1]);
      if (!previous) reject(404, 'Listing not found.');
      const validated = listing({ ...previous, status: nextStatus }, previous);
      const saved = await jobRepo.saveJob(validated, previous.id, session.userId);
      await supabase.audit(session.userId, 'job_status_changed', 'job', saved.id, {
        from: previous.status,
        to: nextStatus,
      });
      json(200, saved);
      return true;
    }

    if (adminJobMatch && method === 'DELETE') {
      requireAdmin(session, config.requireAdminMfa);
      const previous = await jobRepo.getJob(adminJobMatch[1]);
      if (!previous) reject(404, 'Listing not found.');
      const archived = await jobRepo.saveJob({ status: 'Archived' }, previous.id, session.userId);
      await supabase.audit(session.userId, 'job_archived', 'job', archived.id);
      json(200, archived);
      return true;
    }

    // Admin company management
    if (path === '/api/admin/companies' && method === 'GET') {
      requireAdmin(session, config.requireAdminMfa);
      const rows = unwrap(
        await admin.from('companies').select('*').order('created_at', { ascending: false }),
        'List companies',
      );
      json(200, rows || []);
      return true;
    }

    if (path === '/api/admin/companies' && method === 'POST') {
      requireAdmin(session, config.requireAdminMfa);
      const input = await body(req);
      const name = String(input?.name || '').trim().slice(0, 160);
      if (!name) reject(400, 'Company name is required.');
      const created = unwrap(
        await admin
          .from('companies')
          .insert({
            name,
            website: String(input?.website || '').trim().slice(0, 500),
            description: String(input?.description || '').trim().slice(0, 2000),
            verified: Boolean(input?.verified),
            verified_by: input?.verified ? session.userId : null,
            verified_at: input?.verified ? new Date().toISOString() : null,
            created_by: session.userId,
          })
          .select('*')
          .single(),
        'Create company',
      );
      await supabase.audit(session.userId, 'company_created', 'company', created.id, { name });
      json(201, created);
      return true;
    }

    return false;
  }

  return { route };
}
