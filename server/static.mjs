import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { createHash } from 'node:crypto';
import { reject } from './http.mjs';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
};

const files = new Map();
const cache = new Map();

// Keep public URLs independent of the source directory structure (explicit allowlist).
function register(folder, prefix, extensions) {
  const directory = new URL('../public/' + folder + '/', import.meta.url);
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isFile() && extensions.includes(extname(entry.name))) {
      files.set(prefix + entry.name, new URL(entry.name, directory));
    }
  }
}

register('scripts', '/', ['.js', '.mjs']);
register('styles', '/', ['.css']);
register('assets/sketchbook', '/sketchbook/', ['.png', '.jpg', '.woff2']);
for (const name of ['index', 'admin', 'resume', 'jobs', 'company']) {
  const file = new URL('../public/pages/' + name + '.html', import.meta.url);
  files.set('/' + name + '.html', file);
  files.set(name === 'index' ? '/' : '/' + name, file);
}
for (const name of ['pdf.mjs', 'pdf.worker.mjs']) {
  files.set('/vendor/' + name, new URL('../node_modules/pdfjs-dist/build/' + name, import.meta.url));
}
files.set('/vendor/zip.mjs', new URL('../node_modules/fflate/esm/browser.js', import.meta.url));

async function loadAsset(path, file) {
  let entry = cache.get(path);
  if (!entry) {
    const content = await readFile(file);
    const etag = '"' + createHash('sha256').update(content).digest('base64url').slice(0, 16) + '"';
    entry = { content, etag };
    cache.set(path, entry);
  }
  return entry;
}

export async function serveFile(path, req, res) {
  const file = files.get(path);
  if (!file) reject(404, 'Page not found.');
  const { content, etag } = await loadAsset(path, file);
  const ext = extname(path);
  const isImmutableAsset = path.startsWith('/sketchbook/') || path.startsWith('/vendor/');
  res.setHeader(
    'Cache-Control',
    isImmutableAsset ? 'public, max-age=86400' : ext === '.html' || !ext ? 'no-store' : 'public, max-age=300',
  );
  res.setHeader('ETag', etag);
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': types[ext] || types['.html'] });
  res.end(content);
}
