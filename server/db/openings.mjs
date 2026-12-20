const sources = [
  ['stripe', 'Stripe', 'stripe.com'], ['airbnb', 'Airbnb', 'careers.airbnb.com'],
  ['twilio', 'Twilio'], ['gitlab', 'GitLab'], ['appdirect', 'AppDirect'],
  ['rubrik', 'Rubrik', 'www.rubrik.com'], ['okta', 'Okta', 'www.okta.com'],
  ['databricks', 'Databricks', 'databricks.com'], ['mongodb', 'MongoDB', 'www.mongodb.com'],
  ['zscaler', 'Zscaler'],
];
let pending, cache = [], expires = 0;
const cityNames = /\b(bangalore|bengaluru|mumbai|pune|hyderabad|new delhi|delhi|gurugram|gurgaon|mohali|chennai|noida|kolkata|ahmedabad)\b/i;
function locations(label = '') {
  return [...new Set(label.split(';').flatMap(part => {
    const city = part.match(cityNames)?.[0].toLowerCase();
    if (city) return [({bangalore:'Bengaluru', gurgaon:'Gurugram', delhi:'New Delhi'})[city] ||
      city.replace(/\b\w/g, letter => letter.toUpperCase())];
    return /\b(?:india|ind)\b/i.test(part) ? ['India-wide'] : [];
  }))];
}

const skills = ['SQL','Java','Python','Ruby','Go','React','JavaScript','TypeScript','AWS','Kubernetes',
  'Scala','Spark','Kafka','Linux','APIs','Sales','Excel','Analytics','Communication','Accounting',
  'Customer support','Project management','Risk management','Machine learning','Data analysis','Product management'];

export function employerRoles(rows, [slug, company, employerHost], sourceIndex) {
  return rows.flatMap(row => {
    const cities = locations(row.location?.name);
    if (!cities.length || !Number.isSafeInteger(row.id) || row.id <= 0 || row.id >= 10000000000 ||
        !row.title || !URL.canParse(row.absolute_url)) return [];
    const url = new URL(row.absolute_url);
    const hosted = ['boards.greenhouse.io','job-boards.greenhouse.io'].includes(url.hostname)
      && url.pathname.startsWith('/' + slug + '/jobs/');
    if (url.protocol !== 'https:' || (!hosted && url.hostname !== employerHost)) return [];
    const text = (row.content || '').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
      .replace(/<[^>]*>/g,' ').replaceAll('&amp;', '&').replaceAll('&#39;', "'")
      .replaceAll('&nbsp;', ' ').replace(/\s+/g,' ').trim();
    const description = text.split(/what you.ll do|about the role/i).at(-1).trim() || text;
    const technical = /engineering|engineer|software|developer|data scientist|infrastructure|security|technical/i
      .test(row.title) && !/sales|account executive|recruiter/i.test(row.title);
    return {
      id: 10000000000 * (sourceIndex + 1) + row.id, company, title:row.title, city:cities.join(' / '), cities,
      category:technical?'IT':'Non-IT', destination:'External', employerFeed: true, url:row.absolute_url,
      description:description.slice(0,750) + (description.length>750?'…':''),
      skills:skills.filter(s=>new RegExp('\\b'+s+'\\b',s==='Go'?'':'i').test(text)).join(', '),
      employment: /internship|\bintern\b/i.test(row.title)?'Internship':'',
      mode: /^remote\b/i.test(row.location.name) ? 'Remote' : '', experience:'', color:'#e3deff'
    };
  });
}

async function freshRoles() {
  const results = await Promise.allSettled(sources.map(async (source, index) => {
    const response = await fetch('https://boards-api.greenhouse.io/v1/boards/' + source[0] + '/jobs?content=true',
      {signal: AbortSignal.timeout(10000)});
    if (!response.ok) throw Error(source[1] + ' feed unavailable');
    return employerRoles((await response.json()).jobs, source, index);
  }));
  const groups = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  // Alternate employers so the first page includes a mix of companies.
  if (groups.length) {
    cache = [];
    for (let i = 0; i < Math.max(...groups.map(group => group.length)); i++) {
      for (const group of groups) if (group[i]) cache.push(group[i]);
    }
  }
  expires = Date.now() + (groups.length === sources.length ? 900000 : 60000);
  return cache;
}

export async function liveOpenings() {
  if (Date.now() >= expires && !pending) pending = freshRoles().finally(() => { pending = null; });
  return pending || cache;
}

export function pageOf(rows,q) {
  const page=Math.max(1,Number(q.get('page'))||1);
  const size=Math.min(500,Math.max(1,Number(q.get('pageSize'))||12));
  const search=(q.get('q')||'').toLowerCase().trim();
  const filtered=rows.filter(j=>['category','city','mode','employment'].every(k=>!q.get(k)||(k==='city' ? (j.cities || [j.city]).includes(q.get(k)) : q.get(k)===j[k]))
    && [j.title,j.skills,j.company,j.city].join(' ').toLowerCase().includes(search));
  return {items:filtered.slice((page-1)*size,page*size),total:filtered.length,
    facets:{cities:[...new Set(rows.flatMap(j=>j.cities || [j.city]).filter(Boolean))]}};
}
