import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const origin = 'http://127.0.0.1:' + (process.env.EPM_PORT || 4173);
const response = await fetch(origin + '/api/candidate/config', {
  signal: AbortSignal.timeout(2000),
}).catch(() => null);
if (response) {
  const config = await response.json().catch(() => null);
  if (typeof config?.google !== 'boolean') throw Error('Another application is using ' + origin);
  console.log('EPM is already running at ' + origin);
} else {
  if (!process.env.EPM_ADMIN_PASSWORD) {
    const password = randomBytes(24).toString('base64url');
    appendFileSync(new URL('.env', import.meta.url), '\nEPM_ADMIN_PASSWORD=' + password + '\n', {
      mode: 0o600,
    });
    process.env.EPM_ADMIN_PASSWORD = password;
  }
  console.log('Keep this window open while using EPM. The local admin password is in .env.');
  await import('./server.mjs');
}
