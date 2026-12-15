import { readFileSync, readdirSync } from 'node:fs';
import { extname } from 'node:path';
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
// Keep public URLs independent of the source directory structure.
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
for (const name of ['index', 'admin', 'resume', 'jobs']) {
  const file = new URL('../public/pages/' + name + '.html', import.meta.url);
  files.set('/' + name + '.html', file);
  files.set(name === 'index' ? '/' : '/' + name, file);
}
for (const name of ['pdf.mjs', 'pdf.worker.mjs']) {
  files.set('/vendor/' + name, new URL('../node_modules/pdfjs-dist/build/' + name, import.meta.url));
}
files.set('/vendor/zip.mjs', new URL('../node_modules/fflate/esm/browser.js', import.meta.url));

export function serveFile(path, res) {
  const file = files.get(path);
  if (!file) reject(404, 'Page not found.');
  const content = readFileSync(file);
  if (path.startsWith('/sketchbook/')) res.setHeader('Cache-Control', 'private, max-age=86400');
  res.writeHead(200, { 'Content-Type': types[extname(path)] || types['.html'] });
  res.end(content);
}
