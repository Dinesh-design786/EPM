import http from 'node:http';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import './sample-jobs.js';
import { candidateAuth } from './candidates.mjs';
import * as cloud from './supabase.mjs';

const password = process.env.EPM_ADMIN_PASSWORD;
if (!password || password.length < 12) throw Error('Start with the launcher and enter an admin password of at least 12 characters.');
const port = Number(process.env.EPM_PORT || 4173);
const origin = 'http://127.0.0.1:' + port;
const data = new URL('./data/', import.meta.url);
mkdirSync(data, {recursive:true});
const db = new DatabaseSync(process.env.EPM_DATABASE || new URL('jobs.sqlite', data));
db.exec('CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY, record TEXT NOT NULL)');
const insert = db.prepare('INSERT INTO jobs(record) VALUES (?)');
if (!cloud.enabled && !db.prepare('SELECT id FROM jobs LIMIT 1').get()) {
  db.exec('BEGIN');
  for (const job of globalThis.epmSampleJobs) insert.run(JSON.stringify(job));
  db.exec('COMMIT');
}
if (cloud.enabled) {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='candidates'").get()
      && db.prepare('SELECT 1 FROM candidates LIMIT 1').get()) {
    console.warn('Existing SQLite accounts remain local. Candidates must register or sign in with Google in Supabase.');
  }
  await cloud.importListings(db);
  console.log('Using Supabase for jobs and candidate authentication.');
}
const sessions = new Map();
const failures = [];
const files = new Set(['index.html','admin.html','admin.js','board.js','sample-jobs.js']);
files.add('sketchbook.css');
const themeTypes = {png:'image/png',jpg:'image/jpeg',woff2:'font/woff2'};
for(const file of ['jobs.html','login.js','resume.html','resume.js','candidate.css','matching.mjs']) files.add(file);
const vendors=new Map([
  ['/vendor/pdf.mjs','node_modules/pdfjs-dist/build/pdf.mjs'],
  ['/vendor/pdf.worker.mjs','node_modules/pdfjs-dist/build/pdf.worker.mjs'],
  ['/vendor/zip.mjs','node_modules/fflate/esm/browser.js']
]);
const candidates=candidateAuth(db,origin,body);
const digest = value => createHash('sha256').update(value).digest();
const secret = digest(password);
function reject(status, message) { throw Object.assign(Error(message), {status}); }
async function body(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32000) reject(413,'Listing is too long.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { reject(400,'Invalid request.'); }
}
function listing(input, previous) {
  const job = {color:previous?.color || '#e0eacf', sample:previous?.sample || false};
  for (const key of ['company','title','city','mode','category','experience','skills','description','employment','destination','url','status']) {
    job[key] = typeof input?.[key] === 'string' ? input[key].trim() : '';
    if (job[key].length > (key === 'description' ? 8000 : key === 'url' ? 2000 : 200)) reject(400,'Field too long: '+key);
  }
  if (!job.title || !['Draft','Published'].includes(job.status)) reject(400,'Enter a job title and valid status.');
  if (job.status === 'Published') {
    for (const key of ['company','city','experience','description']) if (!job[key]) reject(400,'Enter '+key+' before publishing.');
    const choices = {category:['IT','Non-IT'],mode:['On-site','Remote','Hybrid'],employment:['Full-time','Part-time','Contract','Internship'],destination:['EPM','External']};
    for (const [key, values] of Object.entries(choices)) if (!values.includes(job[key])) reject(400,'Choose a valid '+key+'.');
    if (job.destination === 'External' && !(job.sample && !job.url)) {
      if (!URL.canParse(job.url) || new URL(job.url).protocol !== 'https:') reject(400,'Enter an HTTPS employer application link.');
    }
  }
  if (job.destination !== 'External') job.url = '';
  return job;
}
http.createServer(async (req,res)=>{
  function json(status,value) { res.writeHead(status,{'Content-Type':'application/json'}); res.end(JSON.stringify(value)); }
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  try {
    if (req.headers.host !== new URL(origin).host) reject(403,'Use the local address printed by the launcher.');
    const path = new URL(req.url,origin).pathname;
    const method = req.method;
    const asset = /^\/sketchbook\/([a-z-]+)\.(png|jpg|woff2)$/.exec(path);
    if (method === 'GET' && asset) {
      const content = readFileSync(new URL('.'+path, import.meta.url));
      res.writeHead(200,{'Content-Type':themeTypes[asset[2]],'Cache-Control':'private, max-age=86400'});
      return res.end(content);
    }
    if (method !== 'GET' && req.headers.origin !== origin) reject(403,'Invalid request origin.');
    if(await candidates.route(req,res,new URL(req.url,origin),json)) return;
    const signedIn=Boolean(candidates.session(req));
    if(path==='/api/jobs' && !signedIn) reject(401,'Sign in to browse jobs.');
    if(method==='GET' && (['/jobs','/jobs.html','/resume','/resume.html'].includes(path) && !signedIn || ['/','/index.html'].includes(path) && signedIn)){
      res.writeHead(303,{Location:signedIn?'/jobs':'/'});return res.end();
    }
    if(method==='GET' && vendors.has(path)){
      const source=readFileSync(new URL(vendors.get(path),import.meta.url));
      res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}); return res.end(source);
    }
    const token = /(?:^|; *)epm_session=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
    if (path === '/api/login' && method === 'POST') {
      while (failures.length && failures[0] < Date.now()-60000) failures.shift();
      if (failures.length >= 8) reject(429,'Try again in one minute.');
      const input = await body(req);
      if (!timingSafeEqual(secret,digest(String(input?.password || '')))) { failures.push(Date.now()); reject(401,'Incorrect password.'); }
      const id = randomBytes(32).toString('hex');
      sessions.set(id,Date.now()+8*3600000);
      res.setHeader('Set-Cookie','epm_session='+id+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800');
      return json(200,{ok:true});
    }
    if (path.startsWith('/api/admin/') && !(sessions.get(token)>Date.now())) reject(401,'Sign in to manage listings.');
    if (path === '/api/admin/logout' && method === 'POST') {
      sessions.delete(token);
      res.setHeader('Set-Cookie','epm_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
      return json(200,{ok:true});
    }
    if ((path === '/api/jobs' || path === '/api/admin/jobs') && method === 'GET') {
      if (cloud.enabled) return json(200,await cloud.listJobs(path==='/api/jobs'));
      const rows = db.prepare('SELECT * FROM jobs ORDER BY id DESC').all().map(row=>({...JSON.parse(row.record),id:row.id}));
      return json(200,path === '/api/jobs' ? rows.filter(j=>j.status==='Published') : rows);
    }
    const match = /^\/api\/admin\/jobs\/(\d+)$/.exec(path);
    if ((match && method==='PUT') || (path==='/api/admin/jobs' && method==='POST')) {
      const input = await body(req);
      if (cloud.enabled) {
        const jobId = match?.[1];
        const previous = jobId && await cloud.getJob(jobId);
        if (jobId && !previous) reject(404,'Listing not found.');
        const job = listing(input,previous);
        const id = await cloud.saveJob(job,jobId);
        return json(200,{...job,id});
      }
      const row = match && db.prepare('SELECT record FROM jobs WHERE id=?').get(match[1]);
      if (match && !row) reject(404,'Listing not found.');
      const job = listing(input,row && JSON.parse(row.record));
      const record = JSON.stringify(job);
      if (match) db.prepare('UPDATE jobs SET record=? WHERE id=?').run(record,match[1]);
      const id = match ? Number(match[1]) : Number(insert.run(record).lastInsertRowid);
      return json(200,{...job,id});
    }
    const file = ({'/':'index.html','/jobs':'jobs.html','/resume':'resume.html','/admin':'admin.html'})[path] || path.slice(1);
    if (method!=='GET' || !files.has(file)) reject(404,'Page not found.');
    res.writeHead(200,{'Content-Type':file.endsWith('.css')?'text/css':/\.m?js$/.test(file)?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});
    res.end(readFileSync(new URL(file,import.meta.url)));
  } catch (err) { json(err.status || 500,{error:err.status ? err.message : 'Unable to complete the request.'}); }
}).listen(port,'127.0.0.1',()=>console.log('Candidate board: '+origin+'\nAdmin workspace: '+origin+'/admin'));
