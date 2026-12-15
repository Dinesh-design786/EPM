import { reject } from '../http.mjs';

const paused = 'Email registration is paused. Continue with Google or sign in with a confirmed account.';

export function confirmationPolicy(active = false) {
  // Signup and resend share the same budget. Reserve before starting the network request.
  const recent = new Map();
  return {
    active,
    paused,
    reserve(email, now = Date.now()) {
      if (!active) reject(503, paused);
      const [name, domain, extra] = email.split('@');
      if (
        email.length > 254 || !name || name.length > 64 || !domain || extra !== undefined ||
        !/^[a-z0-9!#$%&'*+/=?^_\x60{|}~.-]+$/i.test(name) ||
        name.startsWith('.') || name.endsWith('.') || name.includes('..') ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain) ||
        /(^|\.)(example\.(com|net|org)|example|invalid|localhost|test|local)$/i.test(domain)
      ) reject(400, 'Check the address and use a real inbox you can access.');

      for (const [key, time] of recent) if (now - time >= 3600000) recent.delete(key);
      if (recent.has(email)) reject(429, 'Check your inbox and spam folder. Wait an hour before requesting another link.');
      if (recent.size >= 10) reject(429, 'Email limit reached. Try later or continue with Google.');
      recent.set(email, now);
    },
  };
}
