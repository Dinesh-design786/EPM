import { loadConfig } from './server/config.mjs';

const config = loadConfig();
const healthUrl = config.origin + '/healthz';
const response = await fetch(healthUrl, {
  signal: AbortSignal.timeout(2000),
}).catch(() => null);

if (response) {
  const health = await response.json().catch(() => null);
  if (health?.service !== 'epm-referral-community') {
    throw Error('Another application is using ' + config.origin);
  }
  console.log('EPM is already running at ' + config.origin);
} else {
  await import('./server.mjs');
}
