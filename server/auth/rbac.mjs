import { reject } from '../http.mjs';

export function requireAuth(session, message = 'Sign in to continue.') {
  if (!session) reject(401, message);
  return session;
}

export function requireRole(session, allowedRoles, message = 'Forbidden.') {
  requireAuth(session);
  if (!allowedRoles.includes(session.role)) reject(403, message);
  return session;
}

export function requireAdmin(session, requireMfa = true) {
  requireRole(session, ['admin'], 'Admin access required.');
  if (requireMfa && session.aal !== 'aal2') {
    reject(403, 'Multi-factor authentication (MFA) is required for admin actions.');
  }
  return session;
}

export async function requireCompanyAccess(supabase, session, companyId) {
  requireAuth(session);
  if (session.role === 'admin') return { isAdmin: true };
  if (session.role !== 'company') reject(403, 'Company member access required.');
  const { data, error } = await supabase.admin
    .from('company_members')
    .select('company_id, member_role')
    .eq('company_id', companyId)
    .eq('user_id', session.userId)
    .maybeSingle();
  if (error || !data) reject(403, 'You do not have access to this company.');
  return { isAdmin: false, membership: data };
}
