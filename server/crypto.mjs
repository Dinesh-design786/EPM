import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('hex');

export const sha256Buffer = (value) => createHash('sha256').update(value).digest();

export const sha256Hex = (value) => createHash('sha256').update(value).digest('hex');

export function hmacSha256Hex(secret, payload) {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

export function safeEqualHex(expectedHex, actualHex) {
  if (typeof expectedHex !== 'string' || typeof actualHex !== 'string') return false;
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(actualHex, 'hex');
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export function safeEqualString(expected, actual) {
  if (typeof expected !== 'string' || typeof actual !== 'string') return false;
  const a = sha256Buffer(expected);
  const b = sha256Buffer(actual);
  return timingSafeEqual(a, b);
}

export function encryptSecret(plaintext, key) {
  if (!key || key.length !== 32) {
    throw Object.assign(Error('EPM_ENCRYPTION_KEY is required to store encrypted credentials.'), {
      status: 503,
    });
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

export function decryptSecret(ciphertextB64, key) {
  if (!key || key.length !== 32) {
    throw Object.assign(Error('EPM_ENCRYPTION_KEY is required to read encrypted credentials.'), {
      status: 503,
    });
  }
  const payload = Buffer.from(ciphertextB64, 'base64');
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const encrypted = payload.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}
