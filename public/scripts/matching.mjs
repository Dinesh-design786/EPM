const aliases = [
  ['js', 'javascript'],
  ['ts', 'typescript'],
  ['react', 'react.js', 'reactjs'],
  ['node.js', 'nodejs'],
  ['postgres', 'postgresql'],
  ['hr', 'human resources'],
  ['qa', 'quality assurance'],
  ['ms excel', 'microsoft excel', 'excel'],
  ['aws', 'amazon web services'],
  ['ml', 'machine learning'],
];
const normalize = (value) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‐‑–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
function mentions(text, term) {
  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?:^|[^\\p{L}\\p{N}_+#])' + literal + '(?=$|[^\\p{L}\\p{N}_+#])', 'u').test(text);
}
export function matchJobs(resume, jobs) {
  const text = normalize(resume);
  return jobs
    .map((job) => {
      const matched = [],
        missing = [],
        seen = new Set();
      for (const skill of (job.skills || '').split(/[,;\n|]/)) {
        const key = normalize(skill);
        if (!key) continue;
        const terms = aliases.find((group) => group.includes(key)) || [key];
        if (seen.has(terms[0])) continue;
        seen.add(terms[0]);
        (terms.some((term) => mentions(text, term)) ? matched : missing).push(skill.trim());
      }
      const score = seen.size ? Math.round((100 * matched.length) / seen.size) : null;
      return { job, matched, missing, score };
    })
    .sort(
      (a, b) =>
        (b.score ?? -1) - (a.score ?? -1) ||
        b.matched.length - a.matched.length ||
        a.job.title.localeCompare(b.job.title),
    );
}
