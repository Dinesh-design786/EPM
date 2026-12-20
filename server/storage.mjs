import { randomUUID } from 'node:crypto';
import { reject } from './http.mjs';

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
};

export function validateResumeFile(filename, buffer) {
  if (!buffer || !buffer.length) reject(400, 'File is empty.');
  if (buffer.length > MAX_BYTES) reject(413, 'Résumé must be 5 MB or smaller.');

  const safeName = String(filename || 'resume.pdf')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 140);
  const ext = safeName.split('.').pop().toLowerCase();
  const mimeType = ALLOWED_TYPES[ext];
  if (!mimeType) reject(400, 'Upload a PDF, DOCX, or TXT résumé.');

  if (ext === 'pdf') {
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      reject(400, 'File content does not match a valid PDF document.');
    }
  } else if (ext === 'docx') {
    if (!(buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)) {
      reject(400, 'File content does not match a valid DOCX archive.');
    }
  } else if (ext === 'txt') {
    if (buffer.includes(0x00)) {
      reject(400, 'Text résumé contains invalid binary bytes.');
    }
  }
  return { safeName, ext, mimeType };
}

export function createResumeStorage(supabase, config) {
  const bucket = config.resumeBucket;

  async function upload(userId, filename, buffer) {
    const { safeName, ext, mimeType } = validateResumeFile(filename, buffer);
    const objectPath = `${userId}/${randomUUID()}.${ext}`;
    const { error } = await supabase.admin.storage.from(bucket).upload(objectPath, buffer, {
      contentType: mimeType,
      upsert: false,
    });
    if (error) reject(503, 'Could not upload résumé to private storage.');
    return { path: objectPath, filename: safeName, contentType: mimeType, size: buffer.length };
  }

  async function createSignedDownloadUrl(objectPath, expiresSeconds = 300) {
    const { data, error } = await supabase.admin.storage
      .from(bucket)
      .createSignedUrl(objectPath, expiresSeconds);
    if (error || !data?.signedUrl) reject(503, 'Could not generate résumé download link.');
    return data.signedUrl;
  }

  return { upload, createSignedDownloadUrl };
}
