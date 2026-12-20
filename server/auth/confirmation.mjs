import { reject } from '../http.mjs';

const paused =
  'Email registration is paused. Continue with Google or sign in with a confirmed account.';

export function validateDeliverableEmail(email) {
  if (typeof email !== 'string') reject(400, 'Enter a valid email address.');
  const normalized = email.trim().toLowerCase();
  const [name, domain, extra] = normalized.split('@');
  if (
    normalized.length > 254 ||
    !name ||
    name.length > 64 ||
    !domain ||
    extra !== undefined ||
    !/^[a-z0-9!#$%&'*+/=?^_\x60{|}~.-]+$/i.test(name) ||
    name.startsWith('.') ||
    name.endsWith('.') ||
    name.includes('..') ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain) ||
    /(^|\.)(example\.(com|net|org)|example|invalid|localhost|test|local)$/i.test(domain)
  ) {
    reject(400, 'Check the address and use a real inbox you can access.');
  }
  return normalized;
}

/**
 * Shared confirmation email circuit breaker & budget policy.
 * In production, pass `checkLimit = supabase.checkRateLimit` so limits are enforced across all instances.
 */
export function confirmationPolicy(active = false, checkLimit = null) {
  const recent = new Map();
  return {
    active,
    paused,
    async reserve(email, now = Date.now()) {
      if (!active) reject(503, paused);
      const normalized = validateDeliverableEmail(email);

      if (checkLimit) {
        const emailOk = await checkLimit('email_confirm:addr:' + normalized, 1, 3600);
        if (!emailOk) {
          reject(429, 'Check your inbox and spam folder. Wait an hour before requesting another link.');
        }
        const globalOk = await checkLimit('email_confirm:global', 10, 3600);
        if (!globalOk) {
          reject(429, 'Email limit reached. Try later or continue with Google.');
        }
        return;
      }

      for (const [key, time] of recent) if (now - time >= 3600000) recent.delete(key);
      if (recent.has(normalized)) {
        reject(429, 'Check your inbox and spam folder. Wait an hour before requesting another link.');
      }
      if (recent.size >= 10) {
        reject(429, 'Email limit reached. Try later or continue with Google.');
      }
      recent.set(normalized, now);
    },
  };
}
