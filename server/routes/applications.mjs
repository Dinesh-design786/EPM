import { body, reject } from '../http.mjs';
import { requireAuth, requireCompanyAccess, requireRole } from '../auth/rbac.mjs';

const REVIEW_TRANSITIONS = ['reviewing', 'shortlisted', 'rejected'];

export function createApplicationRoutes(supabase, storage, config) {
  const { admin, unwrap } = supabase;

  async function route(req, res, url, session, json) {
    const path = url.pathname;
    const method = req.method;

    // Candidate application history
    if (path === '/api/applications' && method === 'GET') {
      requireAuth(session, 'Sign in to view your applications.');
      const rows = unwrap(
        await admin
          .from('applications')
          .select('id, job_id, subscription_id, kind, status, cover_note, resume_filename, created_at, updated_at, jobs(id, title, company, city, mode, destination, url)')
          .eq('user_id', session.userId)
          .order('created_at', { ascending: false }),
        'Load candidate applications',
      );
      json(200, rows || []);
      return true;
    }

    // Apply (internal EPM or external intent) using atomic PostgreSQL credit RPC
    const applyMatch = /^\/api\/jobs\/(\d+)\/apply$/.exec(path);
    if (applyMatch && method === 'POST') {
      requireAuth(session, 'Sign in to apply for jobs.');
      const jobId = Number(applyMatch[1]);
      const input = await body(req);

      const { data: job, error: jobErr } = await admin
        .from('jobs')
        .select('id, destination, url, status')
        .eq('id', jobId)
        .maybeSingle();
      if (jobErr || !job || job.status !== 'Published') reject(404, 'Listing not found.');

      const kind = job.destination === 'External' ? 'external_intent' : 'internal';
      const coverNote = String(input?.coverNote || '').trim().slice(0, 4000);
      let resumePath = null;
      let resumeFilename = null;

      if (kind === 'internal' && input?.resumePath) {
        const requested = String(input.resumePath).trim();
        if (!requested.startsWith(session.userId + '/')) {
          reject(403, 'Invalid résumé reference.');
        }
        resumePath = requested;
        resumeFilename = String(input?.resumeFilename || 'resume').trim().slice(0, 200);
      }

      const { data, error } = await admin.rpc('epm_apply_with_credit', {
        p_user_id: session.userId,
        p_job_id: jobId,
        p_kind: kind,
        p_cover_note: coverNote,
        p_resume_path: resumePath,
        p_resume_filename: resumeFilename,
      });
      if (error) {
        if (error.message?.includes('insufficient_credits')) {
          reject(402, 'Active plan with remaining credits required (₹49 / 7 days / 15 credits).');
        }
        if (error.message?.includes('job_not_available') || error.message?.includes('job_expired')) {
          reject(404, 'This opportunity is no longer accepting applications.');
        }
        reject(500, 'Could not submit application.');
      }
      json(data.duplicate ? 200 : 201, data);
      return true;
    }

    // Signed URL to download attached résumé (owner, owning company member, or admin)
    const resumeUrlMatch = /^\/api\/applications\/([0-9a-f-]{36})\/resume$/i.exec(path);
    if (resumeUrlMatch && method === 'GET') {
      requireAuth(session);
      const appId = resumeUrlMatch[1];
      const app = unwrap(
        await admin
          .from('applications')
          .select('id, user_id, resume_path, resume_filename, jobs(company_id)')
          .eq('id', appId)
          .maybeSingle(),
        'Load application',
      );
      if (!app || !app.resume_path) reject(404, 'No résumé attached to this application.');
      if (session.role !== 'admin' && app.user_id !== session.userId) {
        if (!app.jobs?.company_id) reject(403, 'Forbidden.');
        await requireCompanyAccess(supabase, session, app.jobs.company_id);
      }
      const signedUrl = await storage.createSignedDownloadUrl(app.resume_path, 300);
      json(200, { url: signedUrl, filename: app.resume_filename, expiresIn: 300 });
      return true;
    }

    // Company portal: memberships & own company jobs/applications
    if (path === '/api/company/me' && method === 'GET') {
      requireRole(session, ['company', 'admin'], 'Company access required.');
      const memberships = unwrap(
        await admin
          .from('company_members')
          .select('company_id, member_role, companies(id, name, website, description, verified)')
          .eq('user_id', session.userId),
        'Load company memberships',
      );
      json(200, { companies: (memberships || []).map((m) => ({ ...m.companies, member_role: m.member_role })) });
      return true;
    }

    if (path === '/api/company/applications' && method === 'GET') {
      requireRole(session, ['company', 'admin'], 'Company access required.');
      const companyId = url.searchParams.get('companyId');
      let companyIds = [];
      if (session.role === 'admin' && companyId) {
        companyIds = [companyId];
      } else {
        const { data: memberships } = await admin
          .from('company_members')
          .select('company_id')
          .eq('user_id', session.userId);
        companyIds = (memberships || []).map((m) => m.company_id);
        if (companyId) {
          if (!companyIds.includes(companyId) && session.role !== 'admin') {
            reject(403, 'You do not have access to this company.');
          }
          companyIds = [companyId];
        }
      }
      if (!companyIds.length) {
        json(200, []);
        return true;
      }

      const { data: jobRows } = await admin
        .from('jobs')
        .select('id')
        .in('company_id', companyIds);
      const jobIds = (jobRows || []).map((j) => j.id);
      if (!jobIds.length) {
        json(200, []);
        return true;
      }

      const apps = unwrap(
        await admin
          .from('applications')
          .select('id, job_id, kind, status, cover_note, resume_filename, created_at, updated_at, jobs(title, city), epm_profiles(full_name, email, experience, skills)')
          .in('job_id', jobIds)
          .order('created_at', { ascending: false }),
        'Load company applications',
      );
      json(200, apps || []);
      return true;
    }

    const reviewMatch = /^\/api\/company\/applications\/([0-9a-f-]{36})\/status$/i.exec(path);
    if (reviewMatch && method === 'PATCH') {
      requireRole(session, ['company', 'admin'], 'Company access required.');
      const appId = reviewMatch[1];
      const input = await body(req);
      const nextStatus = String(input?.status || '');
      const note = String(input?.note || '').trim().slice(0, 1000);
      if (!REVIEW_TRANSITIONS.includes(nextStatus)) {
        reject(400, 'Choose reviewing, shortlisted, or rejected.');
      }

      const app = unwrap(
        await admin
          .from('applications')
          .select('id, status, jobs(company_id)')
          .eq('id', appId)
          .maybeSingle(),
        'Load application',
      );
      if (!app) reject(404, 'Application not found.');
      if (session.role !== 'admin') {
        if (!app.jobs?.company_id) reject(403, 'Application is not linked to a company.');
        await requireCompanyAccess(supabase, session, app.jobs.company_id);
      }

      const updated = unwrap(
        await admin
          .from('applications')
          .update({ status: nextStatus })
          .eq('id', appId)
          .select('id, status, updated_at')
          .single(),
        'Update application status',
      );
      await admin.from('application_status_history').insert({
        application_id: appId,
        old_status: app.status,
        new_status: nextStatus,
        changed_by: session.userId,
        note,
      });
      await supabase.audit(session.userId, 'application_status_updated', 'application', appId, {
        from: app.status,
        to: nextStatus,
      });
      json(200, updated);
      return true;
    }

    return false;
  }

  return { route };
}
